import {
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

// Moving one of the app's folders from its old name to its new one, once.
//
// The folder is renamed in place, which is atomic on one volume and never
// copies a file. A link is then left at the old path that leads to the new
// one: a symbolic link on macOS and Linux, a directory junction on Windows
// (which needs no administrator and no developer mode). Paths written down
// before the move, in the app's own records and in other tools' configs, keep
// working through it.
//
// Nothing here copies or deletes a folder with anything in it, and nothing is
// overwritten. When both folders exist, the new one is used and the old one is
// left as it is, unless the caller asks for the two to be joined (`join`).
// When the move cannot be made, the old folder is used for this run and the
// next start tries again. Two processes may run this at once: only one rename
// can succeed, and the other finds the folder already moved.

export type DataFolderMoveOutcome =
  /** Neither folder exists: the new one is used, made by whoever writes there first. */
  | 'fresh'
  /** The old folder was moved to the new name now. */
  | 'moved'
  /** The new folder was already there, and the old path is a link to it or is gone. */
  | 'already-moved'
  /**
   * Both were real folders: the new one's entries were moved into the old one,
   * and then the old one was moved to the new name, as in 'moved'.
   */
  | 'joined'
  /** Both are real folders: the new one is used, and nothing was merged or deleted. */
  | 'both'
  /** A running process holds the old folder, so it was left for this run. */
  | 'in-use'
  /** The rename failed, so the old folder is used for this run. */
  | 'failed'

export type DataFolderMove = {
  outcome: DataFolderMoveOutcome
  /** The folder to use for this run. */
  folder: string
  from: string
  to: string
  /** Whether a link to the new folder is at the old path now. */
  linked: boolean
  /** Why the move failed or the link could not be made, in the system's words. */
  error?: string
  /** When the folders were joined, or a join stopped: the new folder's entries that were moved into the old one. */
  carried?: string[]
  /** The new folder's entries that the old one has its own of, moved into it under another name. */
  setAside?: Array<{ name: string; as: string }>
}

/** The name that the new folder's copy of an entry is given in the old folder when the old one has its own. */
export function setAsideName(name: string, to: string): string {
  return `${name}.from-${basename(to).replace(/^\.+/u, '')}`
}

/** The file operations a move makes, so a suite can fail one the way a locked folder does. */
export type DataFolderMoveFs = {
  lstatSync: typeof lstatSync
  statSync: typeof statSync
  readdirSync: typeof readdirSync
  readlinkSync: typeof readlinkSync
  realpathSync: typeof realpathSync
  renameSync: typeof renameSync
  rmdirSync: typeof rmdirSync
  symlinkSync: typeof symlinkSync
}

export type MoveDataFolderOptions = {
  from: string
  to: string
  platform?: NodeJS.Platform
  /** Whether a running process holds the old folder; asked only when there is something to move. */
  inUse?: () => boolean
  /**
   * When both folders exist, move the new folder's entries into the old one,
   * and then move the old one to the new name. For a folder that something
   * outside the app may make first, such as a key made into `~/.builddog/keys`.
   */
  join?: boolean
  fs?: Partial<DataFolderMoveFs>
}

type Kind = 'none' | 'empty' | 'folder' | 'link' | 'dangling' | 'other'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Move `from` to `to` and leave a link at `from`, as far as that can be done safely; never throws. */
export function moveDataFolder(options: MoveDataFolderOptions): DataFolderMove {
  const fs: DataFolderMoveFs = {
    lstatSync,
    statSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmdirSync,
    symlinkSync,
    ...options.fs,
  }
  const platform = options.platform ?? process.platform
  const { from, to } = options

  const exists = (path: string): boolean => {
    try {
      fs.lstatSync(path)
      return true
    } catch {
      return false
    }
  }

  const kindOf = (path: string): Kind => {
    let info
    try {
      info = fs.lstatSync(path)
    } catch {
      return 'none'
    }
    if (info.isSymbolicLink()) {
      try {
        return fs.statSync(path).isDirectory() ? 'link' : 'other'
      } catch {
        return 'dangling'
      }
    }
    if (!info.isDirectory()) return 'other'
    try {
      return fs.readdirSync(path).length === 0 ? 'empty' : 'folder'
    } catch {
      return 'folder'
    }
  }

  const result = (outcome: DataFolderMoveOutcome, extra: Partial<DataFolderMove> = {}): DataFolderMove => ({
    outcome,
    folder: outcome === 'in-use' || outcome === 'failed' ? from : to,
    from,
    to,
    linked: kindOf(from) === 'link',
    ...extra,
  })

  // A link at the old path, relative where the two folders are side by side so
  // it survives the home folder being copied to another machine. A junction's
  // target has to be absolute.
  const leaveLink = (): string | undefined => {
    try {
      if (platform === 'win32') fs.symlinkSync(to, from, 'junction')
      else fs.symlinkSync(dirname(from) === dirname(to) ? basename(to) : to, from)
      return undefined
    } catch (error) {
      // Another process starting at the same moment made it first.
      if (kindOf(from) === 'link') return undefined
      return errorText(error)
    }
  }

  // Whether the old path is a link that already leads to the new folder, by
  // where it resolves or by what it says. Such a link is never renamed onto its
  // own target, which would leave a link that leads to itself.
  const leadsToNew = (): boolean => {
    try {
      if (resolve(dirname(from), fs.readlinkSync(from)) === resolve(to)) return true
    } catch {
      // Not a link, or not one that can be read.
    }
    try {
      return fs.realpathSync(from) === fs.realpathSync(to)
    } catch {
      return false
    }
  }

  // Both folders are real, and the new one was made by something outside the
  // app, so it holds a few entries at most. They are moved into the old folder
  // one by one, and the old folder then moves to the new name in one rename,
  // as it does when it is alone. An entry that the old folder has its own of
  // is moved in under another name (`setAsideName`), so nothing is lost or
  // overwritten. If any of these renames fails, the join stops before the old
  // folder is moved, and this run uses the old folder, which still has
  // everything that was in it. Its paths never lead nowhere.
  type JoinStop = { stop: DataFolderMove }
  type JoinDone = { carried: string[]; setAside: Array<{ name: string; as: string }> }
  const joinInto = (): JoinStop | JoinDone => {
    if (options.inUse?.()) return { stop: result('in-use') }
    const carried: string[] = []
    const setAside: Array<{ name: string; as: string }> = []
    const stop = (cause: unknown): JoinStop => ({
      stop: result('failed', { error: errorText(cause), carried, setAside }),
    })
    let entries: string[]
    try {
      entries = fs.readdirSync(to)
    } catch (cause) {
      return stop(cause)
    }
    for (const name of entries) {
      const own = exists(join(from, name))
      const as = own ? setAsideName(name, to) : name
      // Two names taken in the old folder: nothing is renamed over either.
      if (own && exists(join(from, as))) {
        // not-copy: This reason only reaches the diagnostics log, as the move's error.
        return stop(`${join(from, name)} and ${join(from, as)} both exist`)
      }
      try {
        fs.renameSync(join(to, name), join(from, as))
      } catch (cause) {
        // Another process starting at the same moment moved it first.
        if (!exists(join(to, name))) continue
        return stop(cause)
      }
      if (own) setAside.push({ name, as })
      else carried.push(name)
    }
    try {
      fs.rmdirSync(to)
    } catch (cause) {
      // Another process finished the join first, or something was put in the new folder since.
      if (kindOf(from) === 'link' && leadsToNew()) return { stop: result('already-moved', { carried, setAside }) }
      if (kindOf(to) !== 'none') return stop(cause)
    }
    return { carried, setAside }
  }

  let source = kindOf(from)
  let target = kindOf(to)
  if (source === 'link' && leadsToNew()) return result('already-moved')

  // Something with nothing in it, or not a folder at all, is nothing to move.
  // Electron may make an empty folder under the app's name before any of the
  // app's code runs, so an empty old folder is not reported as a second copy.
  if (source === 'empty' || source === 'other' || source === 'dangling') source = 'none'

  if (source === 'none') {
    if (target === 'none' || target === 'dangling') return result('fresh')
    return result('already-moved')
  }
  // A link at the old path that leads elsewhere (a person's own, to storage on
  // another disk) is the old folder: it is joined or reported as a second copy
  // like a real one, and moved as a link.
  let joined: JoinDone | null = null
  if (target === 'folder' && (source === 'folder' || source === 'link') && options.join) {
    const joining = joinInto()
    if ('stop' in joining) return joining.stop
    joined = joining
    target = 'none'
  }
  if (target === 'folder' || target === 'link' || target === 'other') return result('both')

  // From here the old folder has something in it and the new one is missing
  // or empty: there is something to move.
  if (!joined && options.inUse?.()) return result('in-use')
  if (target === 'empty') {
    // Only an empty folder can be removed here; one that filled since is kept.
    try {
      fs.rmdirSync(to)
    } catch {
      target = kindOf(to)
      if (target !== 'none') return result(target === 'empty' ? 'failed' : 'both')
    }
  }
  const details = joined ?? {}
  try {
    fs.renameSync(from, to)
  } catch (error) {
    // Another process may have moved it a moment ago.
    const now = kindOf(to)
    if (now === 'folder' || now === 'link') {
      const linkError = kindOf(from) === 'none' ? leaveLink() : undefined
      return result('already-moved', linkError ? { ...details, error: linkError } : details)
    }
    return result('failed', { ...details, error: errorText(error) })
  }
  const linkError = leaveLink()
  return result(joined ? 'joined' : 'moved', linkError ? { ...details, error: linkError } : details)
}

/** A sentence for the diagnostics log about a move worth noting, or null for one that is not. */
export function describeDataFolderMove(move: DataFolderMove, what: string): string | null {
  // not-copy-block: These sentences only go into the diagnostics log (see dataFolderMoveLines).
  switch (move.outcome) {
    case 'moved':
      return move.linked
        ? `Moved ${what} from ${move.from} to ${move.to}, and left a link at the old path.`
        : `Moved ${what} from ${move.from} to ${move.to}, but could not leave a link at the old path${move.error ? `: ${move.error}` : ''}.`
    case 'joined': {
      const linked = move.linked
        ? 'and left a link at the old path'
        : `but could not leave a link at the old path${move.error ? ` (${move.error})` : ''}`
      return `Both ${move.from} and ${move.to} existed. Moved what was in the new one (${joinedEntries(move)}) into the old one, then moved ${what} to ${move.to}, ${linked}.${setAsideSentence(move)}`
    }
    case 'both':
      return `Both ${move.from} and ${move.to} exist, so ${what} is the new one and the old one was left as it is. Nothing was merged or deleted.`
    case 'in-use':
      return `Kept ${what} at ${move.from} for now, because a running BuildDog has it open. It moves to ${move.to} on a start when nothing else is running.`
    case 'failed': {
      const carried =
        move.carried?.length || move.setAside?.length
          ? ` ${joinedEntries(move)} had already been moved from the new folder into the old one.${setAsideSentence(move)}`
          : ''
      return `Could not move ${what} from ${move.from} to ${move.to}${move.error ? ` (${move.error})` : ''}, so this run uses the old folder. The next start tries again.${carried}`
    }
    default:
      return null
  }
}

function joinedEntries(move: DataFolderMove): string {
  const names = [...(move.carried ?? []), ...(move.setAside ?? []).map((entry) => entry.name)]
  return names.length > 0 ? names.join(', ') : 'nothing'
}

function setAsideSentence(move: DataFolderMove): string {
  if (!move.setAside?.length) return ''
  const list = move.setAside.map((entry) => `${entry.name} as ${entry.as}`).join(', ')
  // not-copy: This sentence only goes into the diagnostics log (see dataFolderMoveLines).
  return ` The old folder had its own of some of them, so the new folder's copies were kept beside them: ${list}.`
}

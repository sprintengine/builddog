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
// Then each entry of the old folder that the new one has no entry of that name
// for is moved into it, one rename each. When the move cannot be made, the old
// folder is used for this run and the next start tries again. Two processes may
// run this at once: only one rename can succeed, and the other finds the
// folder already moved.

export type DataFolderMoveOutcome =
  /** Neither folder exists: the new one is used, made by whoever writes there first. */
  | 'fresh'
  /** The old folder was moved to the new name now. */
  | 'moved'
  /** The new folder was already there, and the old path is a link to it or is gone. */
  | 'already-moved'
  /** Both were real folders, and every entry of the old one was moved into the new one, which is used. */
  | 'joined'
  /** Both are real folders: the new one is used, and nothing in it was overwritten or deleted. */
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
  /** When both folders were joined: the entries moved into the new folder. */
  carried?: string[]
  /** When both folders were joined: the entries left in the old folder, because the new one has its own. */
  kept?: string[]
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
   * When both folders exist, move the old folder's entries into the new one
   * where the new one has no entry of that name. For a folder that something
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

  // Both folders are real: each entry of the old one that the new one has no
  // entry of that name for is renamed into it. An entry of the same name in
  // both is left where it is, so nothing is overwritten. The old folder is
  // replaced by the link only once it is empty.
  const joinFolders = (): DataFolderMove => {
    if (options.inUse?.()) return result('in-use')
    const carried: string[] = []
    const kept: string[] = []
    let error: string | undefined
    let entries: string[]
    try {
      entries = fs.readdirSync(from)
    } catch (cause) {
      return result('both', { error: errorText(cause) })
    }
    for (const entry of entries) {
      const into = join(to, entry)
      // There is a moment between this look and the rename in which something
      // else could make the same name; nothing but another BuildDog writes
      // there at start, and it would be doing this same join.
      if (exists(into)) {
        kept.push(entry)
        continue
      }
      try {
        fs.renameSync(join(from, entry), into)
        carried.push(entry)
      } catch (cause) {
        // Another process starting at the same moment moved it first.
        if (!exists(join(from, entry))) continue
        kept.push(entry)
        error ??= errorText(cause)
      }
    }
    const details = { carried, kept, ...(error ? { error } : {}) }
    if (kindOf(from) === 'link') return result('already-moved', details)
    if (kept.length > 0) return result('both', details)
    try {
      fs.rmdirSync(from)
    } catch (cause) {
      // Another process removed it and left the link, or something was put in it since.
      if (kindOf(from) === 'link') return result('already-moved', details)
      return result('both', { ...details, error: errorText(cause) })
    }
    const linkError = leaveLink()
    return result('joined', linkError ? { ...details, error: linkError } : details)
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
  if (source === 'link' && target !== 'none' && target !== 'empty' && target !== 'dangling') {
    return result('already-moved')
  }
  if (target === 'folder' && source === 'folder' && options.join) return joinFolders()
  if (target === 'folder' || target === 'link' || target === 'other') return result('both')

  // From here the old folder has something in it and the new one is missing
  // or empty: there is something to move.
  if (options.inUse?.()) return result('in-use')
  if (target === 'empty') {
    // Only an empty folder can be removed here; one that filled since is kept.
    try {
      fs.rmdirSync(to)
    } catch {
      target = kindOf(to)
      if (target !== 'none') return result(target === 'empty' ? 'failed' : 'both')
    }
  }
  try {
    fs.renameSync(from, to)
  } catch (error) {
    // Another process may have moved it a moment ago.
    const now = kindOf(to)
    if (now === 'folder' || now === 'link') {
      const linkError = kindOf(from) === 'none' ? leaveLink() : undefined
      return result('already-moved', linkError ? { error: linkError } : {})
    }
    return result('failed', { error: errorText(error) })
  }
  const linkError = leaveLink()
  return result('moved', linkError ? { error: linkError } : {})
}

/** A sentence for the diagnostics log about a move worth noting, or null for one that is not. */
export function describeDataFolderMove(move: DataFolderMove, what: string): string | null {
  switch (move.outcome) {
    case 'moved':
      return move.linked
        ? `Moved ${what} from ${move.from} to ${move.to}, and left a link at the old path.`
        : `Moved ${what} from ${move.from} to ${move.to}, but could not leave a link at the old path${move.error ? `: ${move.error}` : ''}.`
    case 'joined':
      return move.linked
        ? `Both ${move.from} and ${move.to} existed, so the old folder's entries were moved into ${what} at the new path, and a link was left at the old path.`
        : `Both ${move.from} and ${move.to} existed, so the old folder's entries were moved into ${what} at the new path, but a link could not be left at the old path${move.error ? `: ${move.error}` : ''}.`
    case 'both':
      if (move.carried || move.kept) {
        const carried = move.carried?.length ? ` Moved ${move.carried.join(', ')} into the new one.` : ''
        const kept = move.kept?.length
          ? ` Kept ${move.kept.join(', ')} in the old one, because the new one has entries of the same names${move.error ? ` or the move failed (${move.error})` : ''}.`
          : ''
        return `Both ${move.from} and ${move.to} exist, so ${what} is the new one.${carried}${kept} Nothing was overwritten or deleted.`
      }
      return `Both ${move.from} and ${move.to} exist, so ${what} is the new one and the old one was left as it is. Nothing was merged or deleted.`
    case 'in-use':
      return `Kept ${what} at ${move.from} for now, because a running BuildDog has it open. It moves to ${move.to} on a start when nothing else is running.`
    case 'failed':
      return `Could not move ${what} from ${move.from} to ${move.to}${move.error ? ` (${move.error})` : ''}, so this run uses the old folder. The next start tries again.`
    default:
      return null
  }
}

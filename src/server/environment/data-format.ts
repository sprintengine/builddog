import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'

import { flushFolderSync, writeFileAtomicSync } from '../platform/atomic-file'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// The format a data folder is written in, and what a start does with a folder
// in another one.
//
// `<data>/format.json` says `{ format, writtenBy }`. There are no steps from
// one format to the next: a folder an older build wrote is set aside whole,
// under a dated name beside it, and BuildDog starts on an empty one. Nothing is
// deleted; the old folder is there to look in or to go back to.
//
// A server never starts on a folder in a newer format than it reads: a tree
// rolled back after a failed update (an SSH machine's previous server) must
// neither write on what a newer build wrote nor set it aside.
//
// The move is renames on one file system, made while the run lock is held and
// before anything reads the folder. A start a crash cut short finishes it: a
// note in the folder (`set-aside.json`) names where its entries go, written
// before the first of them moves and removed once the fresh `format.json` is
// written, so a start never runs on part of an old folder and part of a new
// one.

export const DATA_FORMAT_FILENAME = 'format.json'
/** The note a move in progress leaves, naming the folder it moves the entries to. */
export const SET_ASIDE_NOTE_FILENAME = 'set-aside.json'

/** The format this build reads and writes. */
export const STUDIO_DATA_FORMAT = 11

/** Data written in a format this server does not read: it is updated, not the data rewritten or set aside. */
export class StudioDataTooNewError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StudioDataTooNewError'
  }
}

/** The format file is there but could not be read: nothing moves, and the start is refused. */
export class StudioDataFolderUnreadableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StudioDataFolderUnreadableError'
  }
}

/** A folder an older build wrote that this start may not set aside itself (the desktop's server, after its shell could not). */
export class StudioDataFolderNotSetAsideError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StudioDataFolderNotSetAsideError'
  }
}

/**
 * Which entries of a data folder are BuildDog's to move.
 *
 * - `server`: the folder is the server's alone. Everything moves except what
 *   the start stands on: `run/` (the run lock, sockets, the key file),
 *   `tmp/`, and the logs folder when it sits inside.
 * - `desktop`: the folder is Electron's `userData`, which also holds
 *   Chromium's profile (`Local State`, `SingletonLock`, its storage), open
 *   while the app runs. Only BuildDog's own entries move (`isDesktopStudioEntry`).
 */
type DataFolderLayout = { kind: 'server'; keep: readonly string[] } | { kind: 'desktop' }

export type PreparedDataFolder = {
  format: number
  /** The folder an older build's data was moved to this start, or null. */
  setAsideTo: string | null
}

export type PrepareDataFolderOptions = {
  version: string
  layout: DataFolderLayout
  /** False where the start may not move anything itself: an older folder then refuses the start, in words. */
  setAside?: boolean
  /** The day the set-aside folder is named for. */
  now?: () => Date
  log?: (message: string) => void
  /** The device a folder is on (`stat().dev`); a test's stand-in for a mount point. */
  deviceOf?: (path: string) => number
}

/**
 * Bring the data folder to this build's format, or refuse: called once,
 * holding the run lock, before anything reads it.
 */
export function prepareDataFolder(dataDir: string, options: PrepareDataFolderOptions): PreparedDataFolder {
  const tooNew = (format: number, writtenBy: string | null) =>
    new StudioDataTooNewError(
      copy.server.environment.dataFormat.dataWrittenByNewer(writtenBy, format, options.version, STUDIO_DATA_FORMAT),
    )
  // A newer build's data is never touched, a move it was making included:
  // checked before any note is read, and the note says whose move it is.
  const found = readFormat(dataDir)
  if (found.kind === 'format' && found.format > STUDIO_DATA_FORMAT) throw tooNew(found.format, found.writtenBy)
  const note = readSetAsideNote(dataDir, found.kind !== 'missing')
  if (note && note.format > STUDIO_DATA_FORMAT) throw tooNew(note.format, note.writtenBy)
  const interrupted = note?.to ?? null
  if (interrupted === null) {
    if (found.kind === 'format' && found.format === STUDIO_DATA_FORMAT)
      return { format: STUDIO_DATA_FORMAT, setAsideTo: null }
    // No format: a fresh folder, or one a person or a harness put settings in
    // before its first start. Every build since the database writes a format,
    // so it is never an older build's data, and nothing here reads files that
    // came before the database.
    if (found.kind === 'missing') {
      writeFormat(dataDir, options.version)
      return { format: STUDIO_DATA_FORMAT, setAsideTo: null }
    }
  }
  if (options.setAside === false)
    throw new StudioDataFolderNotSetAsideError(copy.server.environment.dataFormat.holdsDataAnOlderBuildDog(dataDir))
  const target = interrupted ?? setAsideFolderFor(dataDir, (options.now ?? (() => new Date()))())
  const byHand = (why: string) =>
    new StudioDataFolderNotSetAsideError(copy.server.environment.dataFormat.holdsDataAnOlderBuildDog2(dataDir, why))
  // A rename cannot leave the folder's file system (the data folder is a mount
  // point): said before anything moves, never found part way.
  const deviceOf = options.deviceOf ?? ((path: string) => statSync(path).dev)
  if (deviceOf(dataDir) !== deviceOf(dirname(dataDir)))
    throw byHand(copy.server.environment.dataFormat.itIsOnAFile(dirname(target)))
  try {
    mkdirSync(target, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw byHand(copy.server.environment.dataFormat.couldNotBeMade(target, errorMessage(error)))
  }
  // The note first, durably: from here a crash is finished by the next start.
  const noted = { to: target, format: STUDIO_DATA_FORMAT, writtenBy: options.version }
  writeFileAtomicSync(join(dataDir, SET_ASIDE_NOTE_FILENAME), `${JSON.stringify(noted)}\n`, {
    mode: 0o600,
    durable: true,
  })
  for (const name of entriesToMove(dataDir, options.layout)) {
    try {
      renameSync(join(dataDir, name), freeName(target, name))
    } catch (error) {
      // What moved stays moved: the note finishes the move at the next start.
      throw byHand(
        copy.server.environment.dataFormat.couldNotBeMovedTo(join(dataDir, name), target, errorMessage(error)),
      )
    }
  }
  flushFolderSync(target)
  flushFolderSync(dataDir)
  writeFormat(dataDir, options.version)
  // The commit point: once the note is gone the fresh folder stands.
  rmSync(join(dataDir, SET_ASIDE_NOTE_FILENAME), { force: true })
  flushFolderSync(dataDir)
  options.log?.(
    `This data folder was written by an older BuildDog. It was moved to ${target}, and BuildDog started with an empty one. Nothing was deleted.`,
  )
  return { format: STUDIO_DATA_FORMAT, setAsideTo: target }
}

type FoundFormat =
  { kind: 'missing' } | { kind: 'unreadable' } | { kind: 'format'; format: number; writtenBy: string | null }

function readFormat(dataDir: string): FoundFormat {
  let text: string
  try {
    text = readFileSync(join(dataDir, DATA_FORMAT_FILENAME), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' }
    // Not read now (no permission, a disk error, a folder in its place): the
    // data may be fine, so nothing moves and the start is refused, naming it.
    throw new StudioDataFolderUnreadableError(
      copy.server.environment.dataFormat.couldNotBeReadSo(join(dataDir, DATA_FORMAT_FILENAME), errorMessage(error)),
    )
  }
  try {
    const parsed = JSON.parse(text) as { format?: unknown; writtenBy?: unknown }
    if (typeof parsed.format === 'number' && Number.isSafeInteger(parsed.format) && parsed.format >= 1)
      return {
        kind: 'format',
        format: parsed.format,
        writtenBy: typeof parsed.writtenBy === 'string' ? parsed.writtenBy : null,
      }
  } catch {
    // Said below.
  }
  // Set aside like an older folder: moving it loses nothing, and a newer
  // build's own marker always reads.
  return { kind: 'unreadable' }
}

function writeFormat(dataDir: string, version: string): void {
  writeFileAtomicSync(
    join(dataDir, DATA_FORMAT_FILENAME),
    `${JSON.stringify({ format: STUDIO_DATA_FORMAT, writtenBy: version })}\n`,
    { mode: 0o600, durable: true },
  )
}

/**
 * The move a crash cut short: the folder it was taking the entries to, and
 * the format of the build making it; null when there is none.
 */
function readSetAsideNote(
  dataDir: string,
  formatThere: boolean,
): { to: string; format: number; writtenBy: string | null } | null {
  const path = join(dataDir, SET_ASIDE_NOTE_FILENAME)
  // A note that is there but does not say where its move was going: with no
  // format beside it, a move may have taken it, and the folder may be half
  // moved. Nothing is written over that.
  const unusable = () =>
    new StudioDataFolderUnreadableError(
      copy.server.environment.dataFormat.doesNotSayWhereItsMove(path, join(dataDir, DATA_FORMAT_FILENAME)),
    )
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new StudioDataFolderUnreadableError(
      copy.server.environment.dataFormat.couldNotBeReadSo2(path, errorMessage(error)),
    )
  }
  try {
    const note = JSON.parse(text) as { to?: unknown; format?: unknown; writtenBy?: unknown }
    const { to } = note
    // Only ever a folder beside this one, as this code names it.
    if (
      typeof to === 'string' &&
      dirname(to) === dirname(dataDir) &&
      basename(to).startsWith(`${basename(dataDir)}-set-aside-`)
    )
      return {
        to,
        format: typeof note.format === 'number' && Number.isSafeInteger(note.format) ? note.format : STUDIO_DATA_FORMAT,
        writtenBy: typeof note.writtenBy === 'string' ? note.writtenBy : null,
      }
  } catch {
    // Said below.
  }
  // A note torn before it was whole was written before anything moved, so
  // the format is still there; without it, nothing is assumed.
  if (formatThere) return null
  throw unusable()
}

/** `<data>-set-aside-YYYY-MM-DD` beside the folder, numbered when that day's is taken. */
function setAsideFolderFor(dataDir: string, now: Date): string {
  const day = now.toISOString().slice(0, 10)
  const base = `${dataDir}-set-aside-${day}`
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    if (!existsSync(candidate)) return candidate
  }
}

/** A name in the set-aside folder: the entry's own, unless a start that was cut short already put one there. */
function freeName(target: string, name: string): string {
  if (!existsSync(join(target, name))) return join(target, name)
  for (let n = 2; ; n++) if (!existsSync(join(target, `${name}.${n}`))) return join(target, `${name}.${n}`)
}

function entriesToMove(dataDir: string, layout: DataFolderLayout): string[] {
  let names: string[]
  try {
    names = readdirSync(dataDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return names.filter((name) => {
    if (name === SET_ASIDE_NOTE_FILENAME) return false
    if (layout.kind === 'server') return !layout.keep.includes(name)
    return isDesktopStudioEntry(name)
  })
}

/**
 * The entries a server keeps in place: `run/`, `tmp/`, and the top entry of
 * the logs folder when it sits inside the data folder.
 */
export function serverKeeps(dataDir: string, logsDir: string): string[] {
  const keep = ['run', 'tmp']
  const inside = relative(dataDir, logsDir)
  if (inside && !inside.startsWith('..') && !inside.startsWith(sep)) keep.push(inside.split(sep)[0]!)
  return keep
}

// BuildDog's own entries in the desktop's `userData`, named one by one, so an
// entry of Chromium's profile (`Local State`, `chrome_debug.log`, its storage)
// is never among them. `data-folder-entries.test.ts` holds every entry the
// code writes there to this list or to `DESKTOP_LEFT_IN_PLACE`.
const DESKTOP_STUDIO_ENTRIES = new Set([
  // Folders.
  // The agents that were installed from the public registry (custom-agents/agent-installer.ts).
  'acp-agents',
  'agent-prompts',
  'artifacts',
  // A chat on its way to or from another machine (chat-transfer-domain.ts), emptied as the server starts.
  'chat-transfers',
  'cloudflare',
  'conversation-attachments',
  'conversation-first-messages',
  'conversation-images',
  'conversation-plans',
  'database-copies',
  'environment-migration',
  // What an older BuildDog's sync of agent setups replaced here. Nothing writes it now.
  'agent-sync-replaced',
  'extension-agent-contributions',
  // Where an extension sent over the connection is unpacked while it is installed (module-lifecycle.ts).
  'extension-uploads',
  'git-changelists',
  'handover-exports',
  'held-message-pictures',
  // The extensions installed on a server that is not the desktop's own
  // (studio-server.ts), here when such a server shared this folder.
  'installed-extensions',
  // The local copies of projects' knowledge bases kept as GitHub repositories.
  'knowledge-bases',
  'local-servers',
  'marketplace-plugin-staging',
  'migration-backup',
  'module-data',
  'module-secrets',
  'module-storage',
  // The person's projects, a folder for each (projects/projects-store.ts).
  'projects',
  'provider-secrets',
  'pull-requests',
  'repositories',
  // The pictures and files that each schedule keeps (scheduled-agents/attachments.ts).
  'scheduled-agents',
  'scheduled-images',
  'skill-repos',
  'tailnet-remote-conversations',
  'tailnet-uploads',
  'terminal-snapshots',
  'tours',
  'usage',
  'web-uploads',
  'worktree-pool',
  // The database.
  'studio.sqlite',
  'studio.sqlite-wal',
  'studio.sqlite-shm',
  // Files.
  // The public registry's list as it was last read (custom-agents/agent-registry.ts).
  'acp-registry.json',
  'agent-browser-tools.json',
  'agent-chat-sessions.json',
  'agent-launch-settings.json',
  'agent-notifications.json',
  'agent-setup-import.json',
  'agent-sync.json',
  'agent-state.sock',
  'artifacts-cloudflare-token.bin',
  'artifacts-settings.json',
  'artifacts.json',
  'attached-files.json',
  'automation-settings.json',
  'automation.sock',
  'background-mode.json',
  'browser-tab-auto-close.json',
  'builddog-mcp-info.json',
  'chat-container-rows.json',
  'checkpoint-index.json',
  'clerk-refresh-token.bin',
  'cli-model-manifest.json',
  'cli-update-notices.json',
  'client-toolsets.json',
  'closed-workspaces.json',
  'conversation-approval-rules.json',
  'conversation-commands-cache.json',
  'conversation-first-messages.json',
  'conversation-outbox.json',
  // The agents that the person added (custom-agents/custom-agent-store.ts).
  'custom-agents.json',
  'desktop-identity.json',
  'embeds.json',
  'environment-adoptions.json',
  'environment-migration.json',
  'environments.json',
  'extension-approvals.json',
  'extension-catalogue-cache.json',
  'extension-catalogue-release-lock.json',
  'extension-dev-folders.json',
  'extension-kill-list.json',
  'extension-owners.json',
  'file-views.json',
  'format.json',
  'github-token.bin',
  'integration-removal.log',
  'keep-awake.json',
  'launch-notices.json',
  'main-window-placement.json',
  'marketplace-plugin-installs.json',
  'marketplace-registry-cache.json',
  'mcp-http.json',
  // The sealed values of the person's MCP servers (mcp-servers/mcp-server-values.ts).
  'mcp-server-values.json',
  'mobile-bridge.json',
  'model-discovery-cache.json',
  'model-feed-cache.json',
  'module-app-state.json',
  'module-asset-origin-secret',
  'module-enablement.json',
  'multiauth-account-cache.json',
  'multiauth-account-photo.json',
  'multiauth-entitlements-cache.json',
  'multiauth-refresh-token.bin',
  'plugin-installs.json',
  'quit-confirmation.json',
  // The long-lived agents and their routines (residents/residents-store.ts).
  'residents.json',
  'scheduled-agents.json',
  'scheduled-messages.json',
  'settled-chats.json',
  // The places that the owner's machines share, as this machine last heard them.
  'shared-places.json',
  // Which machine is the home machine, and what each setting was when this one last matched it (home-machine/home-store.ts).
  'home-machine.json',
  // What this machine held before the home machine's settings replaced it (home-machine/replaced-items.ts).
  'home-machine-replaced',
  // When each machine mark last changed, from an older BuildDog. Nothing writes it now.
  'machine-mark-sync.json',
  // The machines that the person removed on this device, which no introduction brings back (removed-places.ts).
  'removed-places.json',
  'skill-sources-legacy-adoption.json',
  'skill-sources.json',
  'sources-feed-cache.json',
  'builddog-launch-settings.json',
  'builddog-mcp-audit.jsonl',
  'ssh-environments.json',
  'ssh-machines-preview.json',
  'studio-area-skills.json',
  'studio-data-dir.json',
  'studio-environment.json',
  'studio-local-apps.json',
  'studio-plugin.json',
  'tailnet-fleet-connections.json',
  'tailnet-https-serve.json',
  'tailnet-mesh-connections.json',
  'tailnet-oauth.json',
  'tailnet-remote-devices.json',
  'tailnet-remote-settings.json',
  'text-generation.json',
  'trusted-modules.json',
  'usage-limit-resumes.json',
  'usage-limits-cache.json',
  'web-sessions.json',
  'web-tailscale.json',
  'web.json',
  'window-material.json',
  'workspace-backup.json',
  'workspace-registry.json',
  'worktree-branches.json',
])

/**
 * What BuildDog writes in the desktop's `userData` and leaves in place: what
 * a start stands on (`run/`, the logs), caches it rebuilds, what it installed
 * into this computer's agent CLIs and the files those installs point at (set
 * aside, the fresh app could not take out what an older one put in), and the
 * installed app's own update state. Chromium's entries are not BuildDog's at
 * all, and stay too.
 */
export const DESKTOP_LEFT_IN_PLACE = new Set([
  'run',
  'logs',
  'tmp',
  SET_ASIDE_NOTE_FILENAME,
  'gpu-cache-electron-version',
  'main-compile-cache',
  'ssh-runtime',
  'wsl-runtime',
  'agent-integration',
  'host-context',
  'integration-ledger.json',
  'launch-prompts',
  'shell-integration',
  'tailnet-shares.json',
  'terminal-startup',
  'tool-bin',
  'update-channel.json',
  'update-command.json',
  'update-failed.json',
  'update-install.json',
])

/** Whether an entry of the desktop's `userData` is BuildDog's to move: never one of Chromium's. */
export function isDesktopStudioEntry(name: string): boolean {
  return DESKTOP_STUDIO_ENTRIES.has(name)
}

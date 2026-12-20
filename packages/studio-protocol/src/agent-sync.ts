import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import {
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_AGENT_SYNC_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUPS_CAPABILITY,
  STUDIO_AGENT_SYNC_TAKEN_CAPABILITY,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
} from './handshake.js'

// Keeping what the agents on a person's machines are set up with the same on
// each of them. Each runtime's setup in BuildDog's own folder for it
// (`~/.builddog/agents/<runtime>/`) is one item, `setup:<runtime>`: its
// instructions, settings, skills, MCP servers and the rest that the runtime
// keeps there, never a login, a history or a cache. A machine that also talks
// to an older BuildDog, one that knows only single instructions files, still
// offers and takes `instructions:<runtime>` with that machine alone.
//
// Every synced thing is an item, named `<kind>:<name>`. A reader skips an item
// whose kind it does not know, so a newer machine can list more than an older
// one reads without either being refused.
//
// A machine takes a checksum of each item at start, before it launches an
// agent, and once a day. A checksum that differs from the one it has makes a
// new version, with an id of its own, the checksum, the versions before it
// (`lineage`, its parent first) and when it was made. Versions are told apart
// by id, not by checksum, so a setup that goes back to an earlier state is
// still a newer version. Updates are always taken. A version that descends
// from this machine's is newer. A machine that joins takes the setup of the
// machines that already sync. Two machines that meet with different first
// versions, and two versions that were both changed from the same point, wait
// for the person, who keeps one side (`agentSync.settle`, owner ruling
// 2026-12-19, which replaced the ruling of 2026-12-13 that the later edit
// wins). The same checksum is the same setup, and nothing is written.
//
// Paired machines read each other's versions on `workspaces:read`, the read
// that a paired device's `workspace:read` carries, and an instructions file on
// the same scope (`read`). A whole setup (`readSetup`) holds the keys of MCP
// servers and hooks that run commands, so only an owner's connection reads
// one: a pairing that is the owner's own, as a Standard pairing is. Nothing
// here writes another machine's disk. Each machine takes what it reads and
// writes only its own folders.

/** The kinds of item that are synced. */
export const AGENT_SYNC_KINDS = ['setup', 'instructions'] as const
export type AgentSyncKind = (typeof AGENT_SYNC_KINDS)[number]

/** The most checksums a version carries behind it. */
export const AGENT_SYNC_MAX_LINEAGE = 64
/** The largest instructions file that is synced with an older machine. */
export const AGENT_SYNC_MAX_BYTES = 1024 * 1024
/** The most bytes that a whole setup holds, before base64. */
export const AGENT_SYNC_MAX_SETUP_BYTES = 8 * 1024 * 1024
/** The most files that a whole setup holds. */
export const AGENT_SYNC_MAX_SETUP_FILES = 4000
/** The longest path of a file in a setup, from the runtime's folder. */
export const AGENT_SYNC_MAX_SETUP_PATH = 512

/** A version before another: its id, the checksum of its contents, and the other names it went by (its `aliases`). */
export type AgentSyncAncestor = { id: string; checksum: string; aliases?: string[] }

/** One version of an item, as the machine that knows it records it. */
export type AgentSyncVersion = {
  /** This version's own id: 32 random hex digits, made when the version was. */
  id: string
  /**
   * The SHA-256 of the item, in hex. For an instructions file it is taken
   * over the file's bytes. For a setup it is taken over its files with the
   * machine's home folder read as one token, so that the same setup on two
   * homes has the same checksum.
   */
  checksum: string
  /**
   * The versions before it, newest first, so its parent is the first; at most
   * `AGENT_SYNC_MAX_LINEAGE`. Empty for the first version a machine knew.
   */
  lineage: AgentSyncAncestor[]
  /**
   * The ids of versions on other machines that held the same contents when
   * this one did, so are the same version: what descends from any of them
   * descends from this one. At most `AGENT_SYNC_MAX_LINEAGE`.
   */
  aliases: string[]
  /** When it was made, ms epoch. */
  at: number
  /**
   * The version has been shared with another machine: it was taken from one,
   * found the same as one's, or settled with one, or it follows such a
   * version. One that was only ever edited on its own machine has not been
   * shared. A machine that joins with a version that was never shared takes a
   * shared one; two that were never shared wait for the person to choose. An
   * older build does not send it, and its versions read as never shared.
   */
  shared?: true
}

/** What one machine says it has of one item. */
export type AgentSyncAdvert = {
  /** `<kind>:<name>`, as `setup:claude-code`. */
  item: string
  kind: string
  /** The agent runtime the item belongs to. */
  runtime: string
  version: AgentSyncVersion
}

/** What a runtime's setup holds, counted for its row in Settings. */
export type AgentSyncHolds = {
  /** The instructions file's name, when the setup has one. */
  instructions: string | null
  skills: number
  plugins: number
  mcpServers: number
}

/** How a paired machine with sync on stands with this machine's setup of one runtime. */
export type AgentSyncPeerState = {
  machineName: string
  /** It holds the same setup. */
  same: boolean
  /** It holds a newer setup, which this machine takes. */
  newer: boolean
  /**
   * The setup waits on the person with this machine, and does not sync until
   * they answer (`agentSync.settle`): `source` when the two machines met with
   * different setups, and `conflict` when both changed it apart.
   */
  waiting?: 'source' | 'conflict'
}

/** One runtime's setup on this machine, as Settings shows it. */
export type AgentSyncItemState = {
  /** `setup:<runtime>`. */
  item: string
  runtime: string
  /** The runtime's folder in BuildDog's setup on this machine, written from `~`. */
  folder: string
  /** The version this machine has, null before it has one. */
  version: AgentSyncVersion | null
  /** What the setup holds now; null before it was read. */
  holds: AgentSyncHolds | null
  /** The paired machines with sync on that hold this runtime's setup. */
  peers: AgentSyncPeerState[]
  /** The setup is past `AGENT_SYNC_MAX_SETUP_BYTES` or `AGENT_SYNC_MAX_SETUP_FILES`, and is not synced. */
  tooLarge?: boolean
  /** Why the last update from another machine was not taken, in words, until one is. */
  problem?: string
}

/** Whether sync is on here, and what it holds. */
export type AgentSyncState = {
  /** Off unless the person turned it on on this machine. */
  enabled: boolean
  /**
   * Whether this machine can sync at all: its agents use BuildDog's own
   * folders. A machine whose agents use the person's global folders does not
   * sync, and Settings shows no sync for it.
   */
  available: boolean
  items: AgentSyncItemState[]
}

/**
 * What one sync took from one paired machine and wrote here: each file whose
 * contents changed, as a full path on this machine and as the name that a
 * person reads, which is the path from the agents' folder in BuildDog's setup
 * (`claude/CLAUDE.md`). A removed file is not listed.
 */
export type AgentSyncTaken = {
  machineName: string
  files: Array<{ path: string; name: string }>
  /** What this machine had was its own, and was kept in `agent-sync-replaced` in its data folder before the take. */
  kept?: true
}

/**
 * The files of a setup that differ between this machine and a paired one,
 * with each side's text, null where that side has no such file. A file that
 * is not UTF-8 text on either side carries no text, and says so.
 */
export type AgentSyncCompare = {
  files: Array<{ path: string; mine: string | null; theirs: string | null; notText?: true }>
  /** The checksum of the other machine's setup that was compared, which an answer that takes it names. */
  theirs?: string
}

/** The person's answer for a setup that waits on them with one paired machine: keep this machine's, or take the other's. */
export type AgentSyncSettle = {
  item: string
  machineName: string
  keep: 'mine' | 'theirs'
  /**
   * The checksum of the other machine's setup as the person compared it
   * (`AgentSyncCompare.theirs`). Taking that setup is refused when it has
   * changed since, so that what is taken is what the person saw.
   */
  compared?: string
}

/** An instructions file's text and the version it is, for an older machine. */
export type AgentSyncSide = { text: string; version: AgentSyncVersion }

/** One file of a setup, as it is sent. */
export type AgentSyncSetupFile = {
  /** Its path in the runtime's folder, with `/` between the parts. */
  path: string
  /** Its bytes, in base64: a skill can hold files that are not text. */
  data: string
  /** It may be run, as a hook script is. */
  executable?: boolean
}

/** A whole setup as one machine has it now. */
export type AgentSyncSetup = {
  version: AgentSyncVersion
  /**
   * The home folder of the machine that sent it. A full path that names it is
   * written with the receiving machine's home folder when it is applied.
   */
  home: string
  files: AgentSyncSetupFile[]
  /**
   * The paths that are symbolic links on the machine that sent it. Sync never
   * follows a link, so nothing under one is sent. A machine that takes the
   * setup leaves its own files under these paths as they are, rather than
   * reading the missing files as removed.
   */
  links?: string[]
}

/**
 * The setups that a desktop sends into a chat's container that it started
 * (`agentSync.receiveSetups`), staged as one upload of this as JSON
 * (`CONTAINER_AGENT_SETUPS_MEDIA_TYPE`). Each runtime that is listed is made
 * the same as the desktop's, and a runtime that is not listed is left as it
 * is. A runtime listed with no files has its setup emptied, with its login
 * kept.
 */
export type ContainerAgentSetups = {
  /** The desktop's home folder, which the container swaps for its own in full paths. */
  home: string
  setups: Array<{
    /** `setup:<runtime>`. */
    item: string
    /**
     * The runtime's folder on the desktop. A path that names it is written
     * with the runtime's folder in the container, so a hook that runs a
     * script from the setup finds it there.
     */
    folder: string
    files: AgentSyncSetupFile[]
    /** The paths that are symbolic links on the desktop, as in `AgentSyncSetup`. */
    links?: string[]
  }>
}

/** The media type of the upload that holds `ContainerAgentSetups`. */
export const CONTAINER_AGENT_SETUPS_MEDIA_TYPE = 'application/json'

export type AgentSyncSettingsPatch = { enabled?: boolean }
/**
 * Which setup the agents that a machine's BuildDog starts read: `builddog`,
 * BuildDog's own folder for each runtime (`~/.builddog/agents/<runtime>`),
 * which can sync across the person's machines; or `global`, the runtime's own
 * folder (`~/.claude`, `~/.codex`), which the person's terminal uses too and
 * which never syncs. `builddog` unless the person chose otherwise.
 */
export type AgentSetupMode = 'builddog' | 'global'

/** Every setup a machine can use, the default first. */
export const AGENT_SETUP_MODES = ['builddog', 'global'] as const satisfies readonly AgentSetupMode[]

/** Whether a value names a setup. */
export function isAgentSetupMode(value: unknown): value is AgentSetupMode {
  return value === 'builddog' || value === 'global'
}

/** One runtime whose global folder has something to import, as the first-run setup lists it. */
export type AgentSetupImportRuntime = {
  /** The runtime, named as its folder in BuildDog's setup is: `claude`, `codex` and the rest. */
  runtime: string
  /** Its global folder, written from `~` when it is in the home. */
  folder: string
  holds: AgentSyncHolds
}

/**
 * Whether this machine's one-time import is still to be answered, and what it
 * would bring into BuildDog's own setup. `done` once it has been answered or
 * an upgrade has run it, and then `runtimes` is empty. A machine whose agents
 * use the person's global folders lists what a switch to BuildDog's own setup
 * would bring, but imports only once it has switched.
 */
export type AgentSetupImportOffer = { state: 'offered' | 'done'; runtimes: AgentSetupImportRuntime[] }

/** How many runtimes an import may name. */
export const AGENT_SETUP_IMPORT_MAX_RUNTIMES = 16

type Commanded<T> = { commandId: string } & T

export type StudioAgentSyncMethodMap = {
  /**
   * What this machine has of each item, for a paired machine. `enabled` false
   * says sync is off here, and `items` is empty then.
   */
  'agentSync.versions': {
    params: Record<string, never>
    result: { enabled: boolean; items: AgentSyncAdvert[] }
  }
  /**
   * One instructions file as this machine has it now, with its version, for
   * an older machine. Refused `not_found` while sync is off here, when there
   * is no such file, or when it is not UTF-8 text, and `too_large` past
   * `AGENT_SYNC_MAX_BYTES`.
   */
  'agentSync.read': {
    params: { item: string }
    result: AgentSyncSide
    errors: 'not_found' | 'too_large'
  }
  /**
   * One runtime's whole setup as this machine has it now, with its version,
   * read in one step. Refused `not_found` while sync is off here or when there
   * is no such setup, and `too_large` past the limits.
   */
  'agentSync.readSetup': {
    params: { item: string }
    result: AgentSyncSetup
    errors: 'not_found' | 'too_large'
  }
  /** Sync on this machine, as Settings shows it. Takes each setup's checksum first, while sync is on. */
  'agentSync.state': { params: Record<string, never>; result: AgentSyncState }
  /** Turn sync on or off. */
  'agentSync.setSettings': { params: Commanded<AgentSyncSettingsPatch>; result: AgentSyncState }
  /**
   * Answer a setup that waits on the person with one paired machine
   * (`AgentSyncPeerState.waiting`), under `agent-sync-settle`. The side that
   * loses is kept in `agent-sync-replaced` on this machine, and the other
   * machine takes the answer when it next asks. An item that no longer waits
   * is left as it is. Refused `not_found` for an item or a machine that this
   * machine does not sync, and `unavailable` when the other machine could not
   * be read. The owner's.
   */
  'agentSync.settle': { params: Commanded<AgentSyncSettle>; result: AgentSyncState; errors: 'not_found' }
  /**
   * The files of a setup that differ between this machine and a paired one,
   * read from both now, for the person to compare before they answer, under
   * `agent-sync-settle`. Refused `not_found` for an item or a machine that
   * this machine does not sync, and `unavailable` when the other machine could
   * not be read. The owner's.
   */
  'agentSync.compare': {
    params: { item: string; machineName: string }
    result: AgentSyncCompare
    errors: 'not_found'
  }
  /**
   * Which setup the agents that this machine starts read. Reached on
   * `workspaces:read`, so a paired machine and a phone can show it, under
   * `agent-sync-setup`.
   */
  'agentSync.setup': { params: Record<string, never>; result: { setup: AgentSetupMode } }
  /**
   * Choose the setup that the agents that this machine starts read from now
   * on. A chat that has started already keeps the setup that it started in.
   * The owner's: the person's own windows, and their own paired machines and
   * phone.
   */
  'agentSync.setSetup': { params: Commanded<{ setup: AgentSetupMode }>; result: { setup: AgentSetupMode } }
  /**
   * What the one-time import would bring to this machine, for the first-run
   * setup of a new install, under `agent-setup-import`. The owner's.
   */
  'agentSync.importOffer': { params: Record<string, never>; result: AgentSetupImportOffer }
  /**
   * Import the runtimes named, from the offer, and answer the import for
   * good: none named is the person saying no. Refused `conflict` once it has
   * been answered, and on a machine whose agents use the person's global
   * folders. The owner's.
   */
  'agentSync.import': {
    params: Commanded<{ runtimes: string[] }>
    result: { imported: string[] }
    errors: 'conflict'
  }
  /**
   * In a chat's container that BuildDog made: write the setups of the
   * desktop that started it, staged as an upload of `ContainerAgentSetups`,
   * into the folders that the agents here read. Logins stay. `applied` names
   * each item that was written, and `failed` each that was not, with why.
   * The owner's alone, under `container-agent-setups`.
   */
  'agentSync.receiveSetups': {
    params: Commanded<{ uploadId: string }>
    result: { applied: string[]; failed: Array<{ item: string; message: string }> }
    errors: 'not_found' | 'invalid_params'
  }
}

export type StudioAgentSyncMethod = keyof StudioAgentSyncMethodMap

export type StudioAgentSyncTopicMap = {
  /** Sync on this machine, whole, each time it changes: a setup changed, an update arrived, one was taken. */
  'agentSync.changed': { params: Record<string, never>; payload: AgentSyncState; stream: 'push' }
  /** This machine's setup, each time it is chosen. */
  'agentSync.setupChanged': { params: Record<string, never>; payload: { setup: AgentSetupMode }; stream: 'push' }
  /** Files that sync just took from a paired machine and wrote here, once for each sync that changed any. */
  'agentSync.taken': { params: Record<string, never>; payload: AgentSyncTaken; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

const CHECKSUM = /^[0-9a-f]{64}$/u
const VERSION_ID = /^[0-9a-f]{32}$/u
const ITEM = /^[a-z][a-z-]{0,31}:[A-Za-z0-9._/-]{1,200}$/u
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u

/** Whether a value names an item: `<kind>:<name>`. */
export function isAgentSyncItem(value: unknown): value is string {
  return typeof value === 'string' && ITEM.test(value)
}

/** Whether a value is a version's checksum. */
export function isAgentSyncChecksum(value: unknown): value is string {
  return typeof value === 'string' && CHECKSUM.test(value)
}

/** The item a runtime's instructions file is, for an older machine. */
export function agentInstructionsItem(runtime: string): string {
  return `instructions:${runtime}`
}

/** The item a runtime's whole setup is. */
export function agentSetupItem(runtime: string): string {
  return `setup:${runtime}`
}

/** Whether a value is a version's id. */
export function isAgentSyncVersionId(value: unknown): value is string {
  return typeof value === 'string' && VERSION_ID.test(value)
}

/**
 * Whether a value is a file's path in a setup: relative, with `/` between its
 * parts, and no part that is empty, `.` or `..`. A path like that stays inside
 * the folder that it is joined to on any platform.
 */
export function isAgentSyncSetupPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > AGENT_SYNC_MAX_SETUP_PATH) return false
  if (value.includes('\\') || value.includes('\0') || value.includes(':')) return false
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

function readAncestor(value: unknown): AgentSyncAncestor | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!isAgentSyncVersionId(v.id) || !isAgentSyncChecksum(v.checksum)) return null
  if (v.aliases === undefined) return { id: v.id, checksum: v.checksum }
  if (!Array.isArray(v.aliases) || !v.aliases.every(isAgentSyncVersionId)) return null
  return { id: v.id, checksum: v.checksum, aliases: v.aliases.slice(0, AGENT_SYNC_MAX_LINEAGE) }
}

/** A version as another machine sent it, or null when it is not one. Lineage past the limit is dropped. */
export function readAgentSyncVersion(value: unknown): AgentSyncVersion | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!isAgentSyncVersionId(v.id) || !isAgentSyncChecksum(v.checksum)) return null
  if (!Array.isArray(v.lineage)) return null
  const lineage: AgentSyncAncestor[] = []
  for (const entry of v.lineage.slice(0, AGENT_SYNC_MAX_LINEAGE)) {
    const ancestor = readAncestor(entry)
    if (!ancestor) return null
    lineage.push(ancestor)
  }
  if (!Array.isArray(v.aliases) || !v.aliases.every(isAgentSyncVersionId)) return null
  if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return null
  return {
    id: v.id,
    checksum: v.checksum,
    lineage,
    aliases: v.aliases.slice(0, AGENT_SYNC_MAX_LINEAGE),
    at: v.at,
    ...(v.shared === true ? { shared: true as const } : {}),
  }
}

/**
 * A setup as another machine sent it, or null when it is not one: a path
 * outside the folder, a file named twice, data that is not base64, or more
 * than the limits allow.
 */
export function readAgentSyncSetup(value: unknown): AgentSyncSetup | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  const version = readAgentSyncVersion(v.version)
  if (!version) return null
  if (!isFolder(v.home)) return null
  const files = readSetupFiles(v)
  return files ? { version, home: v.home, ...files } : null
}

function isFolder(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096
}

/** A setup's `files` and `links` as they were sent, or null when they are not those of one setup. */
function readSetupFiles(v: Record<string, unknown>): { files: AgentSyncSetupFile[]; links?: string[] } | null {
  if (!Array.isArray(v.files) || v.files.length > AGENT_SYNC_MAX_SETUP_FILES) return null
  const files: AgentSyncSetupFile[] = []
  const seen = new Set<string>()
  // Base64 holds three bytes in every four characters, and pads each file to four.
  let budget = Math.ceil((AGENT_SYNC_MAX_SETUP_BYTES * 4) / 3) + 4 * AGENT_SYNC_MAX_SETUP_FILES
  for (const entry of v.files) {
    if (typeof entry !== 'object' || entry === null) return null
    const file = entry as Record<string, unknown>
    if (!isAgentSyncSetupPath(file.path) || seen.has(file.path)) return null
    if (typeof file.data !== 'string' || file.data.length % 4 !== 0 || !BASE64.test(file.data)) return null
    budget -= file.data.length
    if (budget < 0) return null
    if (file.executable !== undefined && typeof file.executable !== 'boolean') return null
    seen.add(file.path)
    files.push({ path: file.path, data: file.data, ...(file.executable ? { executable: true } : {}) })
  }
  let links: string[] | undefined
  if (v.links !== undefined) {
    if (!Array.isArray(v.links) || v.links.length > AGENT_SYNC_MAX_SETUP_FILES) return null
    if (!v.links.every(isAgentSyncSetupPath)) return null
    links = v.links
  }
  return { files, ...(links && links.length > 0 ? { links } : {}) }
}

/**
 * The setups that a desktop sent into a container, or null when they are not
 * those: each read as one setup is (`readAgentSyncSetup`), with an item of
 * the kind `setup`, named once.
 */
export function readContainerAgentSetups(value: unknown): ContainerAgentSetups | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!isFolder(v.home) || !Array.isArray(v.setups) || v.setups.length > 32) return null
  const setups: ContainerAgentSetups['setups'] = []
  const seen = new Set<string>()
  for (const entry of v.setups) {
    if (typeof entry !== 'object' || entry === null) return null
    const setup = entry as Record<string, unknown>
    if (!isAgentSyncItem(setup.item) || !setup.item.startsWith('setup:') || seen.has(setup.item)) return null
    if (!isFolder(setup.folder)) return null
    const files = readSetupFiles(setup)
    if (!files) return null
    seen.add(setup.item)
    setups.push({ item: setup.item, folder: setup.folder, ...files })
  }
  return { home: v.home, setups }
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}

const COMMAND = '"commandId" must be a string of 1 to 200 characters.'
const ITEM_WORDS = '"item" names an item, as "setup:claude-code".'

function settingsPatch(value: Record<string, unknown>): StudioParsed<Commanded<AgentSyncSettingsPatch>> {
  if (!id(value.commandId)) return refuse(COMMAND)
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return refuse('"enabled" is true or false.')
  return studioParams({
    commandId: value.commandId,
    ...(value.enabled === undefined ? {} : { enabled: value.enabled }),
  })
}

const anItem = (value: Record<string, unknown>): StudioParsed<{ item: string }> =>
  isAgentSyncItem(value.item) ? studioParams({ item: value.item }) : refuse(ITEM_WORDS)

// Turning sync on here, and reading a whole setup: only an owner's connection,
// which is this machine's own person or a device that is theirs.
const SETTLED_HERE =
  'It reads and writes the setup that the agents on this machine run with, which holds the keys of their MCP servers and hooks that run commands, so only the owner reaches it.'

const peers = { scope: 'workspaces:read', mutation: false, capability: STUDIO_AGENT_SYNC_CAPABILITY } as const
const owners = (scope: 'files:read' | 'settings:write', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_AGENT_SYNC_CAPABILITY, owner: SETTLED_HERE }) as const

// Choosing the setup changes which files every agent here reads: the
// person's own decision, from any of their own devices.
const SETUP_CHOSEN_HERE =
  'It chooses which setup every agent on this machine reads, and only the person whose machine it is decides that.'

// A container takes the setup that every agent in it reads from the desktop
// that started it, which reaches it as the owner.
const SETUP_SENT_IN =
  'It writes the setup that every agent in this container reads, with the keys of MCP servers and hooks that run commands, so only the desktop that owns the container sends it.'

const setupReaders = { scope: 'workspaces:read', capability: STUDIO_AGENT_SYNC_SETUP_CAPABILITY } as const

// What the person's own global folders hold, and copying them into BuildDog's
// setup, are the person's own: only an owner's connection reaches either.
const IMPORTED_HERE =
  "It reads what the person's own agent folders on this machine hold, and copies them into BuildDog's setup, so only the owner reaches it."

const RUNTIME_NAME = /^[a-z][a-z0-9-]{0,31}$/u

export const STUDIO_AGENT_SYNC_METHODS: StudioMethodTable<StudioAgentSyncMethodMap> = {
  'agentSync.versions': { ...peers, params: studioNoParams },
  'agentSync.read': { ...peers, params: anItem },
  'agentSync.readSetup': {
    scope: 'files:read',
    mutation: false,
    capability: STUDIO_AGENT_SYNC_SETUPS_CAPABILITY,
    owner: SETTLED_HERE,
    params: anItem,
  },
  'agentSync.state': { ...owners('files:read', false), params: studioNoParams },
  'agentSync.setSettings': { ...owners('settings:write', true), params: settingsPatch },
  'agentSync.compare': {
    scope: 'files:read',
    mutation: false,
    capability: STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
    owner: SETTLED_HERE,
    params: (value) => {
      if (!isAgentSyncItem(value.item) || !value.item.startsWith('setup:'))
        return refuse('"item" names a setup, as "setup:claude-code".')
      if (!id(value.machineName)) return refuse('"machineName" names a paired machine.')
      return studioParams({ item: value.item, machineName: value.machineName })
    },
  },
  'agentSync.settle': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
    owner: SETTLED_HERE,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      if (!isAgentSyncItem(value.item) || !value.item.startsWith('setup:'))
        return refuse('"item" names a setup, as "setup:claude-code".')
      if (!id(value.machineName)) return refuse('"machineName" names a paired machine.')
      if (value.keep !== 'mine' && value.keep !== 'theirs') return refuse('"keep" is "mine" or "theirs".')
      return studioParams({
        commandId: value.commandId,
        item: value.item,
        machineName: value.machineName,
        keep: value.keep,
      })
    },
  },
  'agentSync.setup': { ...setupReaders, mutation: false, params: studioNoParams },
  'agentSync.setSetup': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
    owner: SETUP_CHOSEN_HERE,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      if (!isAgentSetupMode(value.setup)) return refuse('"setup" is "builddog" or "global".')
      return studioParams({ commandId: value.commandId, setup: value.setup })
    },
  },
  'agentSync.importOffer': {
    scope: 'files:read',
    mutation: false,
    capability: STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
    owner: IMPORTED_HERE,
    params: studioNoParams,
  },
  'agentSync.import': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
    owner: IMPORTED_HERE,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      const runtimes = value.runtimes
      if (
        !Array.isArray(runtimes) ||
        runtimes.length > AGENT_SETUP_IMPORT_MAX_RUNTIMES ||
        !runtimes.every((name) => typeof name === 'string' && RUNTIME_NAME.test(name))
      )
        return refuse('"runtimes" is a list of runtimes from the offer, as "claude".')
      return studioParams({ commandId: value.commandId, runtimes: [...new Set(runtimes as string[])] })
    },
  },
  'agentSync.receiveSetups': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
    owner: SETUP_SENT_IN,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      if (!id(value.uploadId)) return refuse('"uploadId" names the upload that holds the setups.')
      return studioParams({ commandId: value.commandId, uploadId: value.uploadId })
    },
  },
}

export const STUDIO_AGENT_SYNC_TOPICS: StudioTopicTable<StudioAgentSyncTopicMap> = {
  'agentSync.changed': {
    scope: 'files:read',
    capability: STUDIO_AGENT_SYNC_CAPABILITY,
    owner: SETTLED_HERE,
    push: true,
    params: studioNoParams,
  },
  'agentSync.setupChanged': { ...setupReaders, push: true, params: studioNoParams },
  'agentSync.taken': {
    scope: 'files:read',
    capability: STUDIO_AGENT_SYNC_TAKEN_CAPABILITY,
    owner: SETTLED_HERE,
    push: true,
    params: studioNoParams,
  },
}

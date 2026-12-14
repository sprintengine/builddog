import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_AGENT_SYNC_CAPABILITY, STUDIO_AGENT_SYNC_SETUP_CAPABILITY } from './handshake.js'

// Keeping what the agents on a person's machines are set up with the same on
// each of them. Step one keeps each runtime's own global instructions file in
// step (Claude Code's `CLAUDE.md`, Codex's `AGENTS.md`, and the others a
// BuildDog knows), in the place that runtime reads it from.
//
// Every synced thing is an item, named `<kind>:<name>`. Step one has one kind,
// `instructions`, named by its runtime (`instructions:claude-code`). Skills and
// MCP servers come later as kinds of their own; a reader skips an item whose
// kind it does not know, so a newer machine can list more than an older one
// reads without either being refused.
//
// A machine takes a checksum of each item at start, before it launches an
// agent, and once a day. A checksum that differs from the one it has makes a
// new version, with an id of its own, the checksum, the versions before it
// (`lineage`, its parent first) and when it was made. Versions are told apart
// by id, not by checksum, so a file that goes back to an earlier text is still
// a newer version. Comparing one machine's version with another's says which
// is newer: the same checksum is the same text; an id in the other's lineage
// is older; anything else was changed on both machines from the same point,
// and is a conflict.
//
// Paired machines read each other's versions and files (`versions`, `read`)
// on `workspaces:read`, the read a paired device's `workspace:read` carries:
// the same read that already lists a machine's CLIs and a project's skills.
// A machine with sync turned off answers that it is off, and gives no file.
// Nothing here writes another machine's disk: `apply` is an owner's, and
// writes only this machine's own file, once this machine has read the newer
// version from the machine that has it.

/** The kinds of item step one syncs. */
export const AGENT_SYNC_KINDS = ['instructions'] as const
export type AgentSyncKind = (typeof AGENT_SYNC_KINDS)[number]

/** The most checksums a version carries behind it; a machine further behind than this reads as a conflict. */
export const AGENT_SYNC_MAX_LINEAGE = 64
/** The largest file that is synced: far more than any instructions file. */
export const AGENT_SYNC_MAX_BYTES = 1024 * 1024
/** The longest path a person may point a runtime's file at. */
export const AGENT_SYNC_MAX_PATH = 4096

/** A version before another: its id, the checksum of its text, and the other names it went by (its `aliases`). */
export type AgentSyncAncestor = { id: string; checksum: string; aliases?: string[] }

/** One version of an item, as the machine that knows it records it. */
export type AgentSyncVersion = {
  /** This version's own id: 32 random hex digits, made when the version was. */
  id: string
  /** The SHA-256 of the file's bytes, in hex. */
  checksum: string
  /**
   * The versions before it, newest first, so its parent is the first; at most
   * `AGENT_SYNC_MAX_LINEAGE`. Empty for the first version a machine knew.
   */
  lineage: AgentSyncAncestor[]
  /**
   * The ids of versions on other machines that held the same text when this
   * one did, so are the same version: what descends from any of them descends
   * from this one. At most `AGENT_SYNC_MAX_LINEAGE`.
   */
  aliases: string[]
  /** When it was made, ms epoch. */
  at: number
}

/** What one machine says it has of one item. */
export type AgentSyncAdvert = {
  /** `<kind>:<name>`, as `instructions:claude-code`. */
  item: string
  kind: string
  /** The agent runtime the item belongs to. */
  runtime: string
  version: AgentSyncVersion
}

/** A version another machine has of an item that this machine has not taken. */
export type AgentSyncIncoming = {
  /** The pairing it was read over, on this machine. */
  connectionId: string
  machineName: string
  version: AgentSyncVersion
  /** Both machines changed the item from the same version: never applied without the person. */
  conflict: boolean
}

/** One item on this machine, as Settings shows it. */
export type AgentSyncItemState = {
  item: string
  kind: AgentSyncKind
  runtime: string
  /** The file it reads and writes now: the person's choice, else the runtime's own place. */
  path: string
  /** The runtime's own place for it on this machine. */
  defaultPath: string
  /** The file the person pointed it at instead, if any. */
  customPath: string | null
  /** Whether the file is there now. */
  exists: boolean
  /** The version this machine has, null before it has had the file. */
  version: AgentSyncVersion | null
  /** Newer versions on paired machines, and conflicts with them. */
  incoming: AgentSyncIncoming[]
  /** The file is larger than `AGENT_SYNC_MAX_BYTES` and is not synced. */
  tooLarge?: boolean
  /** The file is not UTF-8 text and is not synced. */
  notText?: boolean
}

/** Whether sync is on here, and what it holds. */
export type AgentSyncState = {
  /** Off unless the person turned it on on this machine. */
  enabled: boolean
  /** Take a plain update without asking. Off unless turned on. A conflict always waits for the person. */
  autoApply: boolean
  items: AgentSyncItemState[]
}

/** One side of a comparison: a file's text and the version it is. */
export type AgentSyncSide = { text: string; version: AgentSyncVersion }

/** What the diff viewer shows: this machine's file beside the incoming one. */
export type AgentSyncComparison = {
  item: string
  runtime: string
  /** The file's name, for the viewer's title. */
  fileName: string
  machineName: string
  /** This machine's file, null when it has none. */
  local: AgentSyncSide | null
  incoming: AgentSyncSide
  conflict: boolean
}

export type AgentSyncSettingsPatch = {
  enabled?: boolean
  autoApply?: boolean
  /** A runtime's file, by runtime: a path, or null for its own place. */
  paths?: Record<string, string | null>
}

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
   * One item's file as this machine has it now, with its version. Refused
   * `not_found` while sync is off here, when there is no such file, or when
   * it is not UTF-8 text, and `too_large` past `AGENT_SYNC_MAX_BYTES`.
   */
  'agentSync.read': {
    params: { item: string }
    result: AgentSyncSide
    errors: 'not_found' | 'too_large'
  }
  /** Sync on this machine, as Settings shows it. Takes each file's checksum first, while sync is on. */
  'agentSync.state': { params: Record<string, never>; result: AgentSyncState }
  /** Turn sync or auto-apply on or off, or point a runtime at another file. */
  'agentSync.setSettings': { params: Commanded<AgentSyncSettingsPatch>; result: AgentSyncState }
  /**
   * This machine's file beside the one a paired machine has, for the diff
   * viewer. Refused `not_found` when that machine no longer offers that
   * version, or what it has now is not newer than this machine's and does not
   * conflict with it.
   */
  'agentSync.compare': {
    params: { item: string; connectionId: string; checksum: string }
    result: AgentSyncComparison
    errors: 'not_found'
  }
  /**
   * Settle an incoming version: `incoming` writes it over this machine's file,
   * and `local` (a conflict only) keeps this machine's file as a new version
   * the other machines then take. `localChecksum`, when given, is this
   * machine's file as the person saw it: a file changed since is refused
   * `conflict` and left alone. Taking the incoming side of a conflict needs
   * it, so only a person who saw both sides writes over a conflict.
   */
  'agentSync.apply': {
    params: Commanded<{
      item: string
      connectionId: string
      checksum: string
      keep: 'incoming' | 'local'
      localChecksum?: string | null
    }>
    result: AgentSyncState
    errors: 'not_found' | 'conflict'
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
}

export type StudioAgentSyncMethod = keyof StudioAgentSyncMethodMap

export type StudioAgentSyncTopicMap = {
  /** Sync on this machine, whole, each time it changes: a file changed, an update arrived, one was applied. */
  'agentSync.changed': { params: Record<string, never>; payload: AgentSyncState; stream: 'push' }
  /** This machine's setup, each time it is chosen. */
  'agentSync.setupChanged': { params: Record<string, never>; payload: { setup: AgentSetupMode }; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

const CHECKSUM = /^[0-9a-f]{64}$/u
const VERSION_ID = /^[0-9a-f]{32}$/u
const ITEM = /^[a-z][a-z-]{0,31}:[A-Za-z0-9._/-]{1,200}$/u

/** Whether a value names an item: `<kind>:<name>`. */
export function isAgentSyncItem(value: unknown): value is string {
  return typeof value === 'string' && ITEM.test(value)
}

/** Whether a value is a version's checksum. */
export function isAgentSyncChecksum(value: unknown): value is string {
  return typeof value === 'string' && CHECKSUM.test(value)
}

/** The item a runtime's instructions file is. */
export function agentInstructionsItem(runtime: string): string {
  return `instructions:${runtime}`
}

/** Whether a value is a version's id. */
export function isAgentSyncVersionId(value: unknown): value is string {
  return typeof value === 'string' && VERSION_ID.test(value)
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
  return { id: v.id, checksum: v.checksum, lineage, aliases: v.aliases.slice(0, AGENT_SYNC_MAX_LINEAGE), at: v.at }
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}

const COMMAND = '"commandId" must be a string of 1 to 200 characters.'
const ITEM_WORDS = '"item" names an item, as "instructions:claude-code".'
const CHECKSUM_WORDS = '"checksum" is the SHA-256 of the version, from agentSync.state.'

function settingsPatch(value: Record<string, unknown>): StudioParsed<Commanded<AgentSyncSettingsPatch>> {
  if (!id(value.commandId)) return refuse(COMMAND)
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return refuse('"enabled" is true or false.')
  if (value.autoApply !== undefined && typeof value.autoApply !== 'boolean')
    return refuse('"autoApply" is true or false.')
  let paths: Record<string, string | null> | undefined
  if (value.paths !== undefined) {
    if (typeof value.paths !== 'object' || value.paths === null || Array.isArray(value.paths))
      return refuse('"paths" maps a runtime to a path, or to null.')
    paths = {}
    for (const [runtime, path] of Object.entries(value.paths)) {
      if (!/^[a-z0-9-]{1,64}$/u.test(runtime)) return refuse('"paths" is keyed by runtime, as "claude-code".')
      if (path !== null && (typeof path !== 'string' || path.length > AGENT_SYNC_MAX_PATH))
        return refuse(`A path in "paths" is at most ${AGENT_SYNC_MAX_PATH} characters, or null.`)
      paths[runtime] = path === null || path.trim() === '' ? null : path
    }
  }
  return studioParams({
    commandId: value.commandId,
    ...(value.enabled === undefined ? {} : { enabled: value.enabled }),
    ...(value.autoApply === undefined ? {} : { autoApply: value.autoApply }),
    ...(paths === undefined ? {} : { paths }),
  })
}

function aVersionThere(
  value: Record<string, unknown>,
): StudioParsed<{ item: string; connectionId: string; checksum: string }> {
  if (!isAgentSyncItem(value.item)) return refuse(ITEM_WORDS)
  if (!id(value.connectionId)) return refuse('"connectionId" names the paired machine, from agentSync.state.')
  if (!isAgentSyncChecksum(value.checksum)) return refuse(CHECKSUM_WORDS)
  return studioParams({ item: value.item, connectionId: value.connectionId, checksum: value.checksum })
}

// Turning sync on and writing an agent's file here: only this machine's own
// person decides that, never a machine that is paired with it.
const SETTLED_HERE =
  'It reads and writes the instructions files that the agents on this machine run with, and only the person at this machine decides that.'

const peers = { scope: 'workspaces:read', mutation: false, capability: STUDIO_AGENT_SYNC_CAPABILITY } as const
const owners = (scope: 'files:read' | 'settings:write', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_AGENT_SYNC_CAPABILITY, owner: SETTLED_HERE }) as const

// Choosing the setup changes which files every agent here reads: the
// person's own decision, from any of their own devices.
const SETUP_CHOSEN_HERE =
  'It chooses which setup every agent on this machine reads, and only the person whose machine it is decides that.'

const setupReaders = { scope: 'workspaces:read', capability: STUDIO_AGENT_SYNC_SETUP_CAPABILITY } as const

export const STUDIO_AGENT_SYNC_METHODS: StudioMethodTable<StudioAgentSyncMethodMap> = {
  'agentSync.versions': { ...peers, params: studioNoParams },
  'agentSync.read': {
    ...peers,
    params: (value) => (isAgentSyncItem(value.item) ? studioParams({ item: value.item }) : refuse(ITEM_WORDS)),
  },
  'agentSync.state': { ...owners('files:read', false), params: studioNoParams },
  'agentSync.setSettings': { ...owners('settings:write', true), params: settingsPatch },
  'agentSync.compare': { ...owners('files:read', false), params: aVersionThere },
  'agentSync.apply': {
    ...owners('settings:write', true),
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      const at = aVersionThere(value)
      if (!at.ok) return at
      if (value.keep !== 'incoming' && value.keep !== 'local') return refuse('"keep" is "incoming" or "local".')
      if (
        value.localChecksum !== undefined &&
        value.localChecksum !== null &&
        !isAgentSyncChecksum(value.localChecksum)
      )
        return refuse('"localChecksum" is the SHA-256 of this machine’s file as it was shown, or null.')
      return studioParams({
        commandId: value.commandId,
        ...at.params,
        keep: value.keep,
        ...(value.localChecksum === undefined ? {} : { localChecksum: value.localChecksum as string | null }),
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
}

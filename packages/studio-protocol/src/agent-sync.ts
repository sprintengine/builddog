import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import {
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
} from './handshake.js'

// The setup that the agents on a machine run with: which one they read, the
// one-time import of the person's existing setup, and the setups that a
// desktop sends into a chat's container that it started. Each runtime's setup
// is BuildDog's own folder for it (`~/.builddog/agents/<runtime>/`): its
// instructions, settings, skills, MCP servers and the rest that the runtime
// keeps there, never a login, a history or a cache. A setup in a container's
// upload is named `setup:<runtime>`.
//
// What keeps setups the same on the owner's desktops is the home machine
// (`home-machine.ts`), which reads and writes them one file at a time, within
// the limits below.

/** The most bytes that a whole setup holds, before base64. */
export const AGENT_SYNC_MAX_SETUP_BYTES = 8 * 1024 * 1024
/** The most files that a whole setup holds. */
export const AGENT_SYNC_MAX_SETUP_FILES = 4000
/** The longest path of a file in a setup, from the runtime's folder. */
export const AGENT_SYNC_MAX_SETUP_PATH = 512

/** What a runtime's setup holds, counted for the one-time import. */
export type AgentSyncHolds = {
  /** The instructions file's name, when the setup has one. */
  instructions: string | null
  skills: number
  plugins: number
  mcpServers: number
}

/** One file of a setup, as it is sent. */
export type AgentSyncSetupFile = {
  /** Its path in the runtime's folder, with `/` between the parts. */
  path: string
  /** Its bytes, in base64: a skill can hold files that are not text. */
  data: string
  /** It may be run, as a hook script is. */
  executable?: boolean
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
    /**
     * The paths that are symbolic links on the desktop. A link is never
     * followed, so nothing under one is sent, and the container leaves its own
     * files under these paths as they are.
     */
    links?: string[]
  }>
}

/** The media type of the upload that holds `ContainerAgentSetups`. */
export const CONTAINER_AGENT_SETUPS_MEDIA_TYPE = 'application/json'

/**
 * Which setup the agents that a machine's BuildDog starts read: `builddog`,
 * BuildDog's own folder for each runtime (`~/.builddog/agents/<runtime>`),
 * which the home machine keeps the same on the owner's desktops; or `global`, the runtime's own
 * folder (`~/.claude`, `~/.codex`), which the person's terminal uses too and
 * which is never shared. `builddog` unless the person chose otherwise.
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
  /** This machine's setup, each time it is chosen. */
  'agentSync.setupChanged': { params: Record<string, never>; payload: { setup: AgentSetupMode }; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

const SETUP_ITEM = /^setup:[A-Za-z0-9._/-]{1,200}$/u
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u

/** The name of a runtime's whole setup in a container's upload. */
export function agentSetupItem(runtime: string): string {
  return `setup:${runtime}`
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
 * those: each setup named once, and each file inside its runtime's folder,
 * named once, in base64, within the limits.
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
    if (typeof setup.item !== 'string' || !SETUP_ITEM.test(setup.item) || seen.has(setup.item)) return null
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
  'agentSync.setupChanged': { ...setupReaders, push: true, params: studioNoParams },
}

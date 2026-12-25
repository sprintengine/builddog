import { COMMAND_ID, type Commanded, id, record } from './checks.js'
import { AGENT_SYNC_MAX_SETUP_FILES, isAgentSyncSetupPath } from './agent-sync.js'
import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { isEnvironmentId, type EnvironmentId } from './environment.js'
import { STUDIO_HOME_MACHINE_CAPABILITY } from './handshake.js'

// The home machine: the one desktop whose copy of the person's settings
// counts (docs/design/home-machine.md, record 0003). Every other desktop asks
// it for what it has, sends it what changed here, and takes the rest.
//
// Every synced thing is an item: an id and some content.
//
// - `setup/<runtime>/<path>`: one file of an agent runtime's setup.
// - `name/<machine>`: the name, kind and colour of a machine.
// - `layout/<id>`: one saved layout template.
// - `preference/<field>`: one of the person's settings.
//
// A checksum says whether two copies are the same, and null stands for an
// item that is not there. The methods between two desktops are `list`,
// `read`, `send`, `trade` and `poke`. The ones that Settings and the phone
// use are `state`, `choose` and `setTakesPart`. All of them are the owner's
// alone, because a setup holds the keys of MCP servers and hooks that run
// commands. A setup never holds a login.

/** The person's choice of home machine. Of two choices, the later one wins. */
export type HomeMachineChoice = {
  environmentId: EnvironmentId
  /** What the machine was called when it was chosen. */
  name: string
  /** When the person chose it, ms epoch, and always later than the choice that it replaced. */
  chosenAt: number
}

// ── Between two desktops ────────────────────────────────────────────────────

/**
 * One group of items that a machine syncs, named by how their ids start
 * (`setup/claude-code/`, `name/`). An item that no group covers is not
 * synced on that machine, which says nothing about whether it was deleted.
 */
export type HomeMachineGroup = {
  prefix: string
  /**
   * The paths after the prefix that this machine keeps to itself, each with
   * everything under it: a symbolic link, or a skill that BuildDog copied in.
   */
  apart?: string[]
  /** The setup is past the limits, so none of its items are listed or taken. */
  tooLarge?: true
}

/** An item as it is listed: what it is and how large, without its content. */
export type HomeMachineListed = { id: string; checksum: string; bytes: number }

export type HomeMachineList = { groups: HomeMachineGroup[]; items: HomeMachineListed[] }

/** An item's content: a file's bytes in base64, or the value of anything else. */
export type HomeMachineContent = { data: string; executable?: true } | { value: unknown }

/** An item as the home machine has it now. Both are null when it has none. */
export type HomeMachineItem = { id: string; checksum: string | null; content: HomeMachineContent | null }

/**
 * What a desktop sends (`homeMachine.send`), staged as one upload of this as
 * JSON. `base` is the checksum that the sender last knew on the home machine,
 * and null content is a delete.
 */
export type HomeMachineSent = {
  /** The sender's home folder. A path that names it is written with the home machine's own. */
  home: string
  items: Array<{ id: string; base: string | null; content: HomeMachineContent | null }>
}

/** What became of each item that was sent. */
export type HomeMachineSendAnswer =
  /** The home machine has it now, and reads it back with this checksum. */
  | { id: string; result: 'taken'; checksum: string | null }
  /** The home machine's copy is not the one that the sender knew. Nothing was written. */
  | { id: string; result: 'changed'; checksum: string | null }
  /** The home machine does not sync this item. */
  | { id: string; result: 'apart' }
  | { id: string; result: 'failed'; message: string }

// ── What Settings and the phone show ────────────────────────────────────────

/** An item with the words that a person knows it by, such as `claude/CLAUDE.md`. */
export type HomeMachineNamedItem = { id: string; name: string }

/** Why something waits. */
export type HomeMachineWaitingReason =
  /** The home machine did not answer, or, with a message, a managed policy here or on it forbids asking it. */
  | 'away'
  /** The home machine answers, but its BuildDog is too old to be one. */
  | 'needs_update'
  /** This desktop has no pairing of the owner's own to the home machine, so it cannot ask it. */
  | 'not_paired'
  /** A setup is past the size limits, here or on the home machine. */
  | 'too_large'
  /** An item could not be written, here or on the home machine. */
  | 'cannot_write'

export type HomeMachineWaiting = {
  reason: HomeMachineWaitingReason
  /** How many items wait. It can be 0 for `away`, `needs_update` and `not_paired`, when nothing changed here. */
  count: number
  /** The first of them, at most `HOME_MACHINE_MAX_NAMED`. */
  items: HomeMachineNamedItem[]
  /** For `too_large` and `cannot_write`: the trouble is on the home machine rather than on this desktop. */
  onHome?: true
  /** For `cannot_write`: what went wrong, in words. For `away`: the managed policy's refusal. */
  message?: string
}

/** The most items that a state or a push names one by one. */
export const HOME_MACHINE_MAX_NAMED = 50

/** A desktop that can be chosen as the home machine from here. */
export type HomeMachineCandidate = { environmentId: EnvironmentId; name: string; here?: true }

/** How one desktop stands with the home machine. */
export type HomeMachineState = {
  /** The home machine, or null while none is chosen and nothing syncs. `here` says that it is this desktop. */
  home: (HomeMachineChoice & { here: boolean }) | null
  /** Whether this desktop takes part. False keeps its own settings. Always true on the home machine. */
  takesPart: boolean
  /**
   * The last sync finished and nothing waits. False while no home machine is
   * chosen, while this desktop keeps its own settings, and before the first
   * sync. On the home machine it is true unless one of its setups is too large.
   */
  upToDate: boolean
  waiting: HomeMachineWaiting[]
  /** When this desktop last finished a sync, ms epoch. Null before the first, and on the home machine. */
  lastSyncedAt: number | null
  /** The desktops that can be chosen: this one, and each one that it is paired with as the owner's own. */
  candidates: HomeMachineCandidate[]
  /**
   * This desktop's managed policy does not let it share settings, in words for
   * the person. Nothing syncs and every other method is refused, and the choice
   * above is kept for when it is allowed again.
   */
  notAllowed?: string
}

/** What one sync wrote over here, each kept first in the backup folder. */
export type HomeMachineReplaced = {
  /** The home machine's name. */
  homeName: string
  count: number
  /** The first of them, at most `HOME_MACHINE_MAX_NAMED`. */
  items: HomeMachineNamedItem[]
  /** The folder on this desktop that holds what was here before, as a full path. */
  backupFolder: string
}

export type StudioHomeMachineMethodMap = {
  'homeMachine.state': { params: Record<string, never>; result: HomeMachineState }
  /** Choose the home machine, from `HomeMachineState.candidates`. Refused `not_found` for any other machine. */
  'homeMachine.choose': {
    params: Commanded<{ environmentId: EnvironmentId }>
    result: HomeMachineState
    errors: 'not_found'
  }
  /** Take part, or keep this desktop's own settings. Turning it off is refused `conflict` on the home machine. */
  'homeMachine.setTakesPart': {
    params: Commanded<{ takesPart: boolean }>
    result: HomeMachineState
    errors: 'conflict'
  }
  /** Give another desktop the choice that this one knows, and hear the later of the two. */
  'homeMachine.trade': {
    params: Commanded<{ choice: HomeMachineChoice | null }>
    result: { choice: HomeMachineChoice | null }
  }
  /** The home machine says that something changed on it, and nothing more. The desktop that hears it syncs. */
  'homeMachine.poke': { params: Commanded<Record<never, never>>; result: Record<string, never> }
  /** What the home machine has. This and the next two are refused `conflict` by a machine that is not home. */
  'homeMachine.list': { params: Record<string, never>; result: HomeMachineList; errors: 'conflict' }
  /** The content of the items named, as they are now, and the home folder that their paths name. */
  'homeMachine.read': {
    params: { ids: string[] }
    result: { home: string; items: HomeMachineItem[] }
    errors: 'conflict'
  }
  /**
   * Send items, staged as an upload of `HomeMachineSent` (`uploads.begin` with
   * `purpose: 'file'`). Each is answered on its own.
   */
  'homeMachine.send': {
    params: Commanded<{ uploadId: string }>
    result: { answers: HomeMachineSendAnswer[] }
    errors: 'conflict' | 'not_found' | 'invalid_params'
  }
}

export type StudioHomeMachineMethod = keyof StudioHomeMachineMethodMap

export type StudioHomeMachineTopicMap = {
  /** This desktop's state, whole, each time that it changes. */
  'homeMachine.changed': { params: Record<string, never>; payload: HomeMachineState; stream: 'push' }
  /** A sync wrote over something here, once for each sync that did. */
  'homeMachine.replaced': { params: Record<string, never>; payload: HomeMachineReplaced; stream: 'push' }
}

// ── Reading what another machine sent ───────────────────────────────────────

/** The media type of the upload that holds `HomeMachineSent`. */
export const HOME_MACHINE_SENT_MEDIA_TYPE = 'application/json'
/** The most items that one read names or one send carries. */
export const HOME_MACHINE_MAX_ITEMS = 500

const CHECKSUM = /^[0-9a-f]{64}$/u
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u
const SETUP = /^setup\/[a-z][a-z-]{0,31}\//u
const OTHER = /^(?:name|layout|preference)\/[^\p{Cc}]{1,300}$/u

/** Whether a value is an item's id. A setup's path stays inside the runtime's folder. */
export function isHomeMachineItemId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const setup = SETUP.exec(value)
  return setup ? isAgentSyncSetupPath(value.slice(setup[0].length)) : OTHER.test(value)
}

function readContent(id: string, value: unknown): HomeMachineContent | null {
  if (!record(value)) return null
  if (!id.startsWith('setup/')) return 'value' in value ? { value: value.value } : null
  if (typeof value.data !== 'string' || value.data.length % 4 !== 0 || !BASE64.test(value.data)) return null
  return { data: value.data, ...(value.executable === true ? { executable: true as const } : {}) }
}

const checksumOrNull = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && CHECKSUM.test(value))

/** A choice as another machine sent it, or null when it is not one. */
export function readHomeMachineChoice(value: unknown): HomeMachineChoice | null {
  if (!record(value) || !isEnvironmentId(value.environmentId)) return null
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 200) return null
  if (typeof value.chosenAt !== 'number' || !Number.isSafeInteger(value.chosenAt) || value.chosenAt <= 0) return null
  return { environmentId: value.environmentId, name: value.name, chosenAt: value.chosenAt }
}

/** What was sent, or null when any of it is not in shape. */
export function readHomeMachineSent(value: unknown): HomeMachineSent | null {
  if (!record(value) || typeof value.home !== 'string' || !value.home || value.home.length > 4096) return null
  if (!Array.isArray(value.items) || value.items.length > HOME_MACHINE_MAX_ITEMS) return null
  const items: HomeMachineSent['items'] = []
  for (const item of value.items) {
    if (!record(item) || !isHomeMachineItemId(item.id) || !checksumOrNull(item.base)) return null
    const content = item.content === null ? null : readContent(item.id, item.content)
    if (item.content !== null && !content) return null
    items.push({ id: item.id, base: item.base, content })
  }
  return { home: value.home, items }
}

/** The home machine's list, or null when any of it is not in shape. */
export function readHomeMachineList(value: unknown): HomeMachineList | null {
  if (!record(value) || !Array.isArray(value.groups) || !Array.isArray(value.items)) return null
  const groups: HomeMachineGroup[] = []
  for (const group of value.groups) {
    if (!record(group) || typeof group.prefix !== 'string' || !group.prefix.endsWith('/')) return null
    if (group.apart !== undefined && !Array.isArray(group.apart)) return null
    const apart = (group.apart ?? []) as unknown[]
    if (apart.length > AGENT_SYNC_MAX_SETUP_FILES || !apart.every((path) => typeof path === 'string')) return null
    groups.push({
      prefix: group.prefix,
      ...(apart.length > 0 ? { apart: apart as string[] } : {}),
      ...(group.tooLarge === true ? { tooLarge: true as const } : {}),
    })
  }
  const items: HomeMachineListed[] = []
  for (const item of value.items) {
    if (!record(item) || !isHomeMachineItemId(item.id)) return null
    if (item.checksum === null || !checksumOrNull(item.checksum) || typeof item.bytes !== 'number') return null
    items.push({ id: item.id, checksum: item.checksum, bytes: item.bytes })
  }
  return { groups, items }
}

/** Items that the home machine answered a read with, or null when any of it is not in shape. */
export function readHomeMachineItems(value: unknown): { home: string; items: HomeMachineItem[] } | null {
  if (!record(value) || typeof value.home !== 'string' || !value.home || !Array.isArray(value.items)) return null
  const items: HomeMachineItem[] = []
  for (const item of value.items) {
    if (!record(item) || !isHomeMachineItemId(item.id) || !checksumOrNull(item.checksum)) return null
    const content = item.content === null ? null : readContent(item.id, item.content)
    if ((content === null) !== (item.checksum === null)) return null
    items.push({ id: item.id, checksum: item.checksum, content })
  }
  return { home: value.home, items }
}

// ── The tables ──────────────────────────────────────────────────────────────

const OWNERS =
  "It reads or writes the person's settings and the setup that their agents run with, which holds the keys of their MCP servers and hooks that run commands, so only the owner reaches it."

const reading = {
  scope: 'files:read',
  mutation: false,
  capability: STUDIO_HOME_MACHINE_CAPABILITY,
  owner: OWNERS,
} as const
const writing = {
  scope: 'settings:write',
  mutation: true,
  capability: STUDIO_HOME_MACHINE_CAPABILITY,
  owner: OWNERS,
} as const
const following = {
  scope: 'files:read',
  capability: STUDIO_HOME_MACHINE_CAPABILITY,
  owner: OWNERS,
  push: true,
} as const

export const STUDIO_HOME_MACHINE_METHODS: StudioMethodTable<StudioHomeMachineMethodMap> = {
  'homeMachine.state': { ...reading, params: studioNoParams },
  'homeMachine.choose': {
    ...writing,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      if (!isEnvironmentId(value.environmentId)) return refuse('"environmentId" names one of the desktops to choose.')
      return studioParams({ commandId: value.commandId, environmentId: value.environmentId })
    },
  },
  'homeMachine.setTakesPart': {
    ...writing,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      if (typeof value.takesPart !== 'boolean') return refuse('"takesPart" is true or false.')
      return studioParams({ commandId: value.commandId, takesPart: value.takesPart })
    },
  },
  'homeMachine.trade': {
    ...writing,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      const choice = value.choice === null ? null : readHomeMachineChoice(value.choice)
      if (value.choice !== null && !choice) return refuse('"choice" is { environmentId, name, chosenAt }, or null.')
      return studioParams({ commandId: value.commandId, choice })
    },
  },
  'homeMachine.poke': {
    ...writing,
    params: (value) => (id(value.commandId) ? studioParams({ commandId: value.commandId }) : refuse(COMMAND_ID)),
  },
  'homeMachine.list': { ...reading, params: studioNoParams },
  'homeMachine.read': {
    ...reading,
    params: (value) =>
      Array.isArray(value.ids) && value.ids.length <= HOME_MACHINE_MAX_ITEMS && value.ids.every(isHomeMachineItemId)
        ? studioParams({ ids: [...new Set(value.ids)] })
        : refuse(`"ids" lists at most ${HOME_MACHINE_MAX_ITEMS} items.`),
  },
  'homeMachine.send': {
    ...writing,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      if (!id(value.uploadId)) return refuse('"uploadId" names the upload that holds the items.')
      return studioParams({ commandId: value.commandId, uploadId: value.uploadId })
    },
  },
}

export const STUDIO_HOME_MACHINE_TOPICS: StudioTopicTable<StudioHomeMachineTopicMap> = {
  'homeMachine.changed': { ...following, params: studioNoParams },
  'homeMachine.replaced': { ...following, params: studioNoParams },
}

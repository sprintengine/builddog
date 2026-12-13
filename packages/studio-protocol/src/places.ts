import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import { isEnvironmentId, type EnvironmentId } from './environment.js'
import { STUDIO_SHARED_PLACES_CAPABILITY } from './handshake.js'
import type { TailnetScope } from './tailnet-types.js'

// The list of places that a person's machines share (`places.list`, and the
// `places.changed` push). A place is a server that a client can open a chat
// on: a machine on the tailnet, an SSH machine, a WSL distribution or a
// container. Each is named by its server's stable environment id, so a place
// that is learned from two machines is one place.
//
// A machine lists the places that it added itself, as one list that it owns
// (`SharedPlaceList`), and passes on the lists that it learned from the
// owner's other machines. A list is replaced whole by a newer copy of the
// same owner's list, so a place that its owner removed leaves every list
// when the owner's newer list arrives. Only the owner writes its list, so
// two copies never conflict.
//
// An entry says how a place is reached and nothing more: a tailnet
// listener, an SSH destination as the person's SSH configuration names it,
// or the machine that runs it. It never holds a key, a token or a login, so
// the list alone opens nothing: each device connects with its own access.
//
// Records (`SharedPlaceRecord`) travel in the same answer: a revoked device
// and a forgotten place. Every record is kept, and for one id the newest
// record wins.
//
// Grants. The list and its push are an owner's: a desktop's window, an
// owner's browser tab, and a paired device that holds `machine:operate`. Any
// other client is refused them.
//
// Introductions (`places.introduce`, `places.admit`). A list opens nothing,
// so a device that learns a machine on the tailnet still needs its own way
// in. A machine that the owner paired with both the device and the third
// machine may introduce the one to the other, and this is the one way in
// that is not decided at a desktop window:
// - the device asks the machine that listed the place (`places.introduce`).
//   Only a paired device that holds `machine:operate` there may ask, never a
//   browser tab or a window, and never a device that was itself introduced;
// - that machine asks the third machine (`places.admit`) over its own
//   pairing, which must hold `machine:operate` there and must be a direct
//   pairing, not an introduction;
// - the third machine mints a device with `machine:operate` alone, bound to
//   the node that the introducing machine bound the device to. A device with
//   no node binding is not introduced. A second introduction of the same node
//   by the same machine replaces the first;
// - the token travels back to the device on the same two authenticated
//   connections, and is never kept by the machine in the middle.
// So an introduction grants no more than the owner's own device already
// holds, only to a node that the owner already let in, and only through a
// machine that a person paired by hand at both ends.

/** The kinds of place a list names. */
export const SHARED_PLACE_KINDS = ['tailnet', 'ssh', 'wsl', 'container'] as const
export type SharedPlaceKind = (typeof SHARED_PLACE_KINDS)[number]

type SharedPlaceBase = {
  /** The place's server's environment id: the same on every machine. */
  id: EnvironmentId
  /** What the machine that added it calls it. */
  name: string
  /**
   * When its owner first listed it, in ms since the epoch. A forget record
   * hides it only when the record is newer, so a place that is added again
   * later shows again.
   */
  addedAt: number
}

/** One place, as its owner lists it: how it is reached depends on its kind. */
export type SharedPlaceEntry =
  | (SharedPlaceBase & {
      kind: 'tailnet'
      /** That machine's listener on the tailnet, `host:port`. */
      tailnet: string
    })
  | (SharedPlaceBase & {
      kind: 'ssh'
      /** The SSH destination as the person typed it: an alias of their SSH configuration, or `user@host`. */
      ssh: string
    })
  | (SharedPlaceBase & {
      kind: 'wsl' | 'container'
      /** The environment id of the machine that runs it, which carries a connection to it. */
      via: EnvironmentId
    })

/** One machine's own places, whole, as it last said them. */
export type SharedPlaceList = {
  /** The environment id of the machine that added these places: the only one that writes this list. */
  addedBy: EnvironmentId
  /** When its owner last changed the list, in ms since the epoch. A newer copy replaces an older one whole. */
  at: number
  places: SharedPlaceEntry[]
}

/** A place with the machine that added it: what a reader of the merged list works with. */
export type SharedPlace = SharedPlaceEntry & { addedBy: EnvironmentId }

/** What a record says: a device that was revoked, or a place that was forgotten. */
export const SHARED_PLACE_RECORD_KINDS = ['revoke', 'forget'] as const
export type SharedPlaceRecordKind = (typeof SHARED_PLACE_RECORD_KINDS)[number]

/** A revoke or a forget, kept in the shared list so that every machine hears it. */
export type SharedPlaceRecord = {
  kind: SharedPlaceRecordKind
  /**
   * What was revoked or forgotten. For a revoke, the stable id of the tailnet
   * node that the device is bound to: a device has a different pairing on each
   * machine, and the node is the one name that every machine can match. For a
   * forget, the place's environment id.
   */
  id: string
  /** When it was written, in ms since the epoch. */
  at: number
  /** The device that wrote it. */
  by: string
}

/** Everything a machine knows of the shared list: its own list, the lists it learned, and the records. */
export type SharedPlaces = { lists: SharedPlaceList[]; records: SharedPlaceRecord[] }

/** The most lists, places in one list, and records that a reader keeps. */
export const SHARED_PLACES_MAX_LISTS = 256
export const SHARED_PLACES_MAX_PER_LIST = 1024
export const SHARED_PLACES_MAX_RECORDS = 4096

/** Where a revoke that was written on this machine has reached: each paired machine that holds the record now, or not yet. */
export type SharedPlaceRevoke = {
  /** The tailnet node that the record names. */
  id: string
  /** The device's name here when it was revoked. */
  name: string
  at: number
  machines: { name: string; held: boolean }[]
}

export type StudioPlacesMethodMap = {
  /**
   * This machine's own places and every list that it learned, with the
   * records. An owner's connection only.
   */
  'places.list': { params: Record<string, never>; result: SharedPlaces }
  /**
   * Introduce the asking device to a tailnet place that this machine listed.
   * A paired device that holds `machine:operate` here, and that was not
   * itself introduced, may ask.
   */
  'places.introduce': {
    params: { commandId: string; placeId: EnvironmentId }
    result: PlaceIntroduction
    errors: 'owner_required' | 'not_found' | 'conflict'
  }
  /**
   * Admit a device that the asking machine introduces. The asking machine
   * must be paired here directly and hold `machine:operate`.
   */
  'places.admit': {
    params: { commandId: string; deviceName: string; node: PlaceAdmissionNode }
    result: PlaceAdmission
    errors: 'owner_required' | 'conflict'
  }
  /**
   * Write a revoke or a forget into the shared list here, and act on it here:
   * a revoke revokes the devices bound to the node, and a forget removes this
   * machine's pairing with the place. Asked by a window or a browser tab, the
   * machine also tells every paired machine that it can reach now. `at` is
   * the time of a record that another machine wrote, which a machine that
   * tells this one keeps; absent, it is now. Answers the list as it stands
   * after.
   */
  'places.record': {
    params: { commandId: string; kind: SharedPlaceRecordKind; id: string; at?: number }
    result: SharedPlaces
  }
  /** The revokes that were written on this machine, and which paired machines hold each. */
  'places.revokes': { params: Record<string, never>; result: { revokes: SharedPlaceRevoke[] } }
}

/** The tailnet node that an introduced device is bound to, as the introducing machine bound it. */
export type PlaceAdmissionNode = { stableNodeId: string; name: string | null; loginName: string | null }

/** What the third machine answers an introduction: the new device, and the listener to use it on. */
export type PlaceAdmission = {
  /** The third machine's listener on the tailnet, `host:port`. */
  endpoint: string
  deviceId: string
  /** The name that the device is listed under there. */
  deviceName: string
  /** The device's token: answered once, and kept only by the device that was introduced. */
  deviceToken: string
  scopes: TailnetScope[]
}

/** What the introducing machine answers the device: the admission, with the place it is for. */
export type PlaceIntroduction = PlaceAdmission & {
  placeId: EnvironmentId
  /** What the introducing machine calls the third machine. */
  machineName: string
}

export type StudioPlacesMethod = keyof StudioPlacesMethodMap

export type StudioPlacesTopicMap = {
  /** The same answer, whole, each time that it changes. */
  'places.changed': { params: Record<string, never>; payload: SharedPlaces; stream: 'push' }
}

// ── Reading what another machine sent ───────────────────────────────────────

const ID = /^[A-Za-z0-9_-]{1,128}$/u
const MAX_NAME = 200
const MAX_REACH = 300

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function name(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_NAME
}

/** A tailnet listener: no space or control character, and never one that starts with `-`. */
function reach(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_REACH &&
    !value.startsWith('-') &&
    !/[\s\p{Cc}]/u.test(value)
  )
}

// The rule that an SSH destination which a person types is held to
// (`parseDestination` in src/main/environments/ssh/ssh-command.ts), so that a
// learned destination is never weaker than a typed one: no option, no
// control, shell or ssh token character, and no `%` outside an IPv6 zone. A
// test there holds the two to the same answers.
const SSH_FORBIDDEN = /[\s;|&$`'"<>()\\*?{}[\]!#~^,]/u
const SSH_USER = /^[\p{L}\p{N}._-]{1,64}$/u
const SSH_HOST = /^[\p{L}\p{N}._-]{1,253}$/u
const SSH_IPV6 = /^[0-9A-Fa-f:.]{2,45}(%[A-Za-z0-9_.-]{1,32})?$/u

/** Whether a value is an SSH destination that a person could have typed: an alias, `user@host`, with a port or not. */
export function isSharedSshDestination(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > MAX_REACH) return false
  if (value.startsWith('-') || /\p{Cc}/u.test(value)) return false
  if (value.includes('%') && !/^(?:[^@\s]+@)?\[[^\]]+%[A-Za-z0-9_.-]+\](?::\d+)?$/u.test(value)) return false
  let rest = value
  const at = rest.lastIndexOf('@')
  if (at !== -1) {
    if (!SSH_USER.test(rest.slice(0, at))) return false
    rest = rest.slice(at + 1)
  }
  let host = rest
  let port: number | null = null
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/u.exec(rest)
  if (bracketed) {
    host = bracketed[1]!
    if (!SSH_IPV6.test(host)) return false
    if (bracketed[2]) port = Number(bracketed[2])
  } else {
    const colon = rest.lastIndexOf(':')
    if (colon !== -1 && rest.indexOf(':') === colon) {
      host = rest.slice(0, colon)
      if (!/^\d{1,5}$/u.test(rest.slice(colon + 1))) return false
      port = Number(rest.slice(colon + 1))
    } else if (colon !== -1) {
      if (!SSH_IPV6.test(rest)) return false
      host = rest
    }
    if (!host.includes(':') && (SSH_FORBIDDEN.test(host) || !SSH_HOST.test(host))) return false
  }
  if (port !== null && (port < 1 || port > 65_535)) return false
  return !host.startsWith('-') && !host.startsWith('.')
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One entry as another machine sent it, with the members it does not define dropped; null when it is not one. */
export function readSharedPlaceEntry(value: unknown): SharedPlaceEntry | null {
  if (!record(value)) return null
  if (!isEnvironmentId(value.id) || !name(value.name) || !time(value.addedAt)) return null
  const base = { id: value.id, name: value.name, addedAt: value.addedAt }
  switch (value.kind) {
    case 'tailnet':
      return reach(value.tailnet) ? { ...base, kind: 'tailnet', tailnet: value.tailnet } : null
    case 'ssh':
      return isSharedSshDestination(value.ssh) ? { ...base, kind: 'ssh', ssh: value.ssh } : null
    case 'wsl':
    case 'container':
      return isEnvironmentId(value.via) && value.via !== value.id ? { ...base, kind: value.kind, via: value.via } : null
    default:
      return null
  }
}

/** One owner's list, its entries read one by one (an entry that does not read is left out, as is a second copy of an id). */
export function readSharedPlaceList(value: unknown): SharedPlaceList | null {
  if (!record(value) || !isEnvironmentId(value.addedBy) || !time(value.at) || !Array.isArray(value.places)) return null
  const seen = new Set<string>()
  const places: SharedPlaceEntry[] = []
  for (const item of value.places.slice(0, SHARED_PLACES_MAX_PER_LIST)) {
    const entry = readSharedPlaceEntry(item)
    // A machine is not a place of its own list.
    if (!entry || entry.id === value.addedBy || seen.has(entry.id)) continue
    seen.add(entry.id)
    places.push(entry)
  }
  return { addedBy: value.addedBy, at: value.at, places }
}

/** One record, or null when it is not one. */
export function readSharedPlaceRecord(value: unknown): SharedPlaceRecord | null {
  if (!record(value)) return null
  if (value.kind !== 'revoke' && value.kind !== 'forget') return null
  if (typeof value.id !== 'string' || !ID.test(value.id) || !time(value.at)) return null
  if (typeof value.by !== 'string' || !ID.test(value.by)) return null
  return { kind: value.kind, id: value.id, at: value.at, by: value.by }
}

/**
 * The shared list as another machine sent it. What does not read is left
 * out, never repaired, and the counts are held to the limits above. Nothing
 * is merged here: two copies of one owner's list both come through.
 */
export function readSharedPlaces(value: unknown): SharedPlaces {
  if (!record(value)) return { lists: [], records: [] }
  const lists = Array.isArray(value.lists)
    ? value.lists
        .slice(0, SHARED_PLACES_MAX_LISTS)
        .map(readSharedPlaceList)
        .filter((list): list is SharedPlaceList => list !== null)
    : []
  const records = Array.isArray(value.records)
    ? value.records
        .slice(0, SHARED_PLACES_MAX_RECORDS)
        .map(readSharedPlaceRecord)
        .filter((entry): entry is SharedPlaceRecord => entry !== null)
    : []
  return { lists, records }
}

const DEVICE_ID = /^tnd_[A-Za-z0-9_-]{1,64}$/u
const DEVICE_TOKEN = /^mctn_[A-Za-z0-9_-]{20,200}$/u

/**
 * An admission as the third machine sent it, or null. It must grant
 * `machine:operate` and nothing else, so an answer that would grant less, or
 * more, is not taken.
 */
export function readPlaceAdmission(value: unknown): PlaceAdmission | null {
  if (!record(value)) return null
  if (!reach(value.endpoint) || !name(value.deviceName)) return null
  if (typeof value.deviceId !== 'string' || !DEVICE_ID.test(value.deviceId)) return null
  if (typeof value.deviceToken !== 'string' || !DEVICE_TOKEN.test(value.deviceToken)) return null
  if (!Array.isArray(value.scopes) || value.scopes.length !== 1 || value.scopes[0] !== 'machine:operate') return null
  return {
    endpoint: value.endpoint,
    deviceId: value.deviceId,
    deviceName: value.deviceName,
    deviceToken: value.deviceToken,
    scopes: ['machine:operate'],
  }
}

/** An introduction as the introducing machine sent it, or null: an admission, for the place that was asked about. */
export function readPlaceIntroduction(value: unknown, placeId: EnvironmentId): PlaceIntroduction | null {
  const admission = readPlaceAdmission(value)
  if (!admission || !record(value) || value.placeId !== placeId || !name(value.machineName)) return null
  return { ...admission, placeId, machineName: value.machineName }
}

const COMMAND_ID = '"commandId" names this command: a string of 1 to 200 characters.'

function commandId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !value.includes('\0')
}

function introduceParams(value: Record<string, unknown>): StudioParsed<{ commandId: string; placeId: EnvironmentId }> {
  if (!commandId(value.commandId)) return refuse(COMMAND_ID)
  if (!isEnvironmentId(value.placeId)) return refuse('"placeId" is the environment id of a place in the shared list.')
  return studioParams({ commandId: value.commandId, placeId: value.placeId })
}

function recordParams(
  value: Record<string, unknown>,
): StudioParsed<{ commandId: string; kind: SharedPlaceRecordKind; id: string; at?: number }> {
  if (!commandId(value.commandId)) return refuse(COMMAND_ID)
  if (value.kind !== 'revoke' && value.kind !== 'forget') return refuse('"kind" is "revoke" or "forget".')
  if (typeof value.id !== 'string' || !ID.test(value.id))
    return refuse('"id" is the tailnet node of a revoked device, or the environment id of a forgotten place.')
  if (value.at !== undefined && !time(value.at)) return refuse('"at" is the time of the record, in ms since the epoch.')
  return studioParams({
    commandId: value.commandId,
    kind: value.kind,
    id: value.id,
    ...(value.at !== undefined ? { at: value.at } : {}),
  })
}

function nodeText(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= MAX_NAME && !value.includes('\0'))
}

function admitParams(
  value: Record<string, unknown>,
): StudioParsed<{ commandId: string; deviceName: string; node: PlaceAdmissionNode }> {
  if (!commandId(value.commandId)) return refuse(COMMAND_ID)
  if (!name(value.deviceName)) return refuse('"deviceName" is the name of the device that is introduced.')
  const node = value.node
  if (
    !record(node) ||
    typeof node.stableNodeId !== 'string' ||
    !ID.test(node.stableNodeId) ||
    !nodeText(node.name) ||
    !nodeText(node.loginName)
  )
    return refuse('"node" is the tailnet node that the introduced device is bound to.')
  return studioParams({
    commandId: value.commandId,
    deviceName: value.deviceName,
    node: { stableNodeId: node.stableNodeId, name: node.name, loginName: node.loginName },
  })
}

// ── Grants ──────────────────────────────────────────────────────────────────

// The list and its push carry every place that the owner's machines know.
const OWNERS_PLACES = 'It lists every place that the owner’s machines know, for the owner’s own devices.'

// An introduction lets a device in elsewhere, so it is the owner's, and the
// handler holds it to a paired device that holds `machine:operate` (see the
// comment at the top). It is not a window's: the whole point is that a device
// asks for it, and the grant it makes is held to the owner's own.
const OWNERS_INTRODUCTION =
  'It lets one of the owner’s own devices into another of the owner’s machines, so only the owner’s own devices may ask.'

// A record revokes devices and removes pairings on every machine that hears it.
const OWNERS_RECORD =
  'It revokes the owner’s devices or forgets the owner’s places on every machine, so only the owner may write it.'

export const STUDIO_PLACES_METHODS: StudioMethodTable<StudioPlacesMethodMap> = {
  'places.list': {
    scope: null,
    mutation: false,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_PLACES,
    params: studioNoParams,
  },
  'places.introduce': {
    scope: null,
    mutation: true,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_INTRODUCTION,
    params: introduceParams,
  },
  'places.admit': {
    scope: null,
    mutation: true,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_INTRODUCTION,
    params: admitParams,
  },
  'places.record': {
    scope: null,
    mutation: true,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_RECORD,
    params: recordParams,
  },
  'places.revokes': {
    scope: null,
    mutation: false,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_PLACES,
    params: studioNoParams,
  },
}

export const STUDIO_PLACES_TOPICS: StudioTopicTable<StudioPlacesTopicMap> = {
  'places.changed': {
    scope: null,
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    owner: OWNERS_PLACES,
    push: true,
    params: studioNoParams,
  },
}

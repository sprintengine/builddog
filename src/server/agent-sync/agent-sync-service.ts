import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import {
  type AgentSetupMode,
  AGENT_SYNC_MAX_BYTES,
  readAgentSyncSetup,
  readAgentSyncVersion,
  type AgentSyncAdvert,
  type AgentSyncHolds,
  type AgentSyncItemState,
  type AgentSyncPeerState,
  type AgentSyncSettingsPatch,
  type AgentSyncCompare,
  type AgentSyncSettle,
  type AgentSyncSetup,
  type AgentSyncSide,
  type AgentSyncState,
  type AgentSyncTaken,
  type AgentSyncVersion,
} from '../../../packages/studio-protocol/src/agent-sync'
import {
  STUDIO_AGENT_SYNC_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUPS_CAPABILITY,
} from '../../../packages/studio-protocol/src/handshake'
import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { copy } from '../../shared/copy'
import { normalizeTailnetScopes, tailnetDeviceIsOwners, tailnetScopeGrantsAccess } from '../../shared/tailnet'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { machineAgentSetup } from '../platform/agent-setup-mode'
import { writeFileAtomic } from '../platform/atomic-file'
import {
  fromHome,
  instructionsRuntimeOf,
  onDisk,
  setupRuntimeOf,
  SYNC_RUNTIMES,
  syncedFolder,
  type SyncRuntime,
} from './runtime-setups'
import {
  applySetup,
  createSetupFileCache,
  readSetup,
  rewriteHome,
  setupChecksum,
  type SetupFile,
  type SetupFileCache,
} from './setup-files'
import { keepReplacedFiles } from './replaced-files'
import { createAgentSyncStore, type AgentSyncRecord, type AgentSyncStore } from './sync-store'
import {
  alignedVersion,
  checksumOf,
  descendsFrom,
  nextVersion,
  relateVersions,
  settledVersion,
  settleWith,
  takenVersion,
  takesOver,
  type Settling,
} from './sync-versions'

// Sync of each agent runtime's setup between a person's paired machines.
//
// Off until the person turns it on, on each machine. While it is on, this
// machine takes a checksum of each runtime's setup when it starts, just before
// it launches an agent, and once a day; a checksum it has not seen is a new
// version (sync-versions.ts). There is no file watcher. What a setup holds is
// listed beside each runtime in runtime-setups.ts.
//
// Each machine says what it has when a paired machine asks (`versions`), and
// asks its paired machines in turn each time the mesh finds one reachable:
// the same check that keeps a machine's row in Settings right. With a machine
// whose BuildDog says `agent-sync-setups`, over a pairing that is the owner's
// own, whole setups are synced. With a machine whose BuildDog says only
// `agent-sync`, the single instructions files are synced as before, with that
// machine alone. A file taken that way changes the setup that holds it, and
// so the version that every other machine reads. A machine from before sync
// is skipped without a word.
//
// Updates are always taken. An offer that this machine's version is behind is
// read from that machine, its checksum checked, and written here. A machine
// that joins takes the setup of the machines that already sync. The first
// meeting of two machines whose versions were never shared, and two shared
// versions that were both changed from the same point, wait for the person
// (`settleWith` in sync-versions.ts, `settle` here).
// Nothing another machine sends is written outside this machine's BuildDog
// folders. No step that holds this machine's record waits on another machine,
// so two machines that take from each other at once do not wait on each other.
//
// Whether this machine syncs at all is `available`: its agents must use their
// BuildDog folders. That is the one place that answers it.

type Refused<C extends string> = { ok: false; code: C; message: string }
export type AgentSyncResult<T, C extends string = never> = { ok: true; value: T } | Refused<C | 'unavailable'>

/** A paired machine this one may ask: the pairing's id, its name, and what it granted this machine there. */
type AgentSyncPeer = { id: string; machineName: string; scopes: readonly string[] }

/** What sync asks of a paired machine's BuildDog. */
export type AgentSyncPeerClient = Pick<StudioClient, 'supports' | 'request'>

/** The paired machines, as the mesh holds them. */
export type AgentSyncPeers = {
  list(): AgentSyncPeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: AgentSyncPeerClient) => Promise<T>): Promise<T>
  /** Hear each machine the mesh has just found reachable (the presence check). Returns the unsubscriber. */
  onReached?(listener: (connectionId: string) => void): () => void
}

export type AgentSyncServiceOptions = {
  /** BuildDog's data folder, as the platform names it: where the record is kept. */
  dataDir: () => string
  /** This machine's user and system; the real ones unless a test gives its own. */
  pathContext?: () => AgentConfigContext
  /** Which setup this machine's agents use (platform/agent-setup-mode.ts). In the person's global setup nothing syncs. */
  setup?: () => AgentSetupMode
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => AgentSyncPeers | null
  store?: AgentSyncStore
  now?: () => number
  /** How often the setups are read again without anything else asking. A day unless a test says. */
  dailyMs?: number
  /**
   * How long after a paired machine read a setup or a file from this one that
   * this machine asks its paired machines again, so that the state it shows
   * says that the other machine took it. A few seconds unless a test says;
   * null asks nothing.
   */
  recheckMs?: number | null
  log?: (message: string) => void
}

export type AgentSyncService = {
  /** Whether this machine can sync at all: its agents use BuildDog's own folders. */
  available(): boolean
  /** Sync on this machine, as Settings shows it. */
  state(): Promise<AgentSyncState>
  setSettings(patch: AgentSyncSettingsPatch): Promise<AgentSyncResult<AgentSyncState>>
  /** What this machine has, for a paired machine: nothing while sync is off here. */
  versions(): Promise<{ enabled: boolean; items: AgentSyncAdvert[] }>
  /** One instructions file as this machine has it, for an older machine. */
  read(item: string): Promise<AgentSyncResult<AgentSyncSide, 'not_found' | 'too_large'>>
  /** One runtime's whole setup as this machine has it, for a paired machine. */
  readSetup(item: string): Promise<AgentSyncResult<AgentSyncSetup, 'not_found' | 'too_large'>>
  /**
   * The person's answer for a setup that waits on them with one paired
   * machine: keep this machine's, or take the other's. The side that loses is
   * kept in `agent-sync-replaced` here. An item that no longer waits is left
   * as it is.
   */
  settle(input: AgentSyncSettle): Promise<AgentSyncResult<AgentSyncState, 'not_found'>>
  /**
   * The files of a setup that differ between this machine and a paired one,
   * each as both sides' text, so that the person can compare them before an
   * answer. Full paths in the other machine's home are written with this one's.
   */
  compare(input: { item: string; machineName: string }): Promise<AgentSyncResult<AgentSyncCompare, 'not_found'>>
  /** Take a checksum of every setup now. */
  snapshot(): Promise<void>
  /** Ask the paired machines (or one) what they have now, and take what is newer. */
  checkPeers(connectionId?: string): Promise<void>
  /** BuildDog is about to launch an agent: read every setup, and take its checksum while sync is on, without holding the launch up. */
  beforeAgentLaunch(): void
  /** Every change to the state. Returns the unsubscriber. */
  onChanged(listener: (state: AgentSyncState) => void): () => void
  /** The files that each sync took from a paired machine changed here, once for each sync that changed any. Returns the unsubscriber. */
  onTaken(listener: (taken: AgentSyncTaken) => void): () => void
  /** Take the first checksums, ask the paired machines, and keep doing both daily. */
  start(): void
  /** Stop asking: the daily timer and the presence check's hook end. */
  stop(): void
}

const DAY_MS = 24 * 60 * 60_000

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** A file's text, or null when its bytes are not UTF-8 (and so would not come back the same from the wire). */
function utf8Text(bytes: Uint8Array): string | null {
  try {
    return UTF8.decode(bytes)
  } catch {
    return null
  }
}

/** Whether a pairing lets this machine read the other's versions and instructions files: its workspace read, which an owner's pairing also carries. */
export function pairingMayReadInstructions(scopes: readonly string[]): boolean {
  if (tailnetDeviceIsOwners(scopes)) return true
  return tailnetScopeGrantsAccess(new Set(normalizeTailnetScopes([...scopes])), 'workspace:read')
}

/** Whether a pairing lets this machine read the other's whole setups: it is the owner's own (`agentSync.readSetup`). */
export function pairingMayReadSetups(scopes: readonly string[]): boolean {
  return tailnetDeviceIsOwners(scopes)
}

function realPathContext(): AgentConfigContext {
  return { home: homedir(), env: process.env, platform: process.platform }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cloneRecord(record: AgentSyncRecord): AgentSyncRecord {
  return { enabled: record.enabled, versions: { ...record.versions }, pending: [...record.pending] }
}

/** What one paired machine last said it has, and how this machine syncs with it. */
type PeerView = {
  /** Whole setups, or only the instructions files of a machine from before them. */
  setups: boolean
  adverts: Map<string, AgentSyncVersion>
}

/** Adverts as a paired machine sent them: only the items this machine syncs with it, each read with care. */
function readAdverts(value: unknown, setups: boolean): Map<string, AgentSyncVersion> {
  const adverts = new Map<string, AgentSyncVersion>()
  if (!Array.isArray(value)) return adverts
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const advert = entry as Record<string, unknown>
    if (typeof advert.item !== 'string') continue
    if (!(setups ? setupRuntimeOf(advert.item) : instructionsRuntimeOf(advert.item))) continue
    const version = readAgentSyncVersion(advert.version)
    if (version) adverts.set(advert.item, version)
  }
  return adverts
}

/** A setup's files as they arrived, as bytes. */
function filesOf(setup: AgentSyncSetup): SetupFile[] {
  return setup.files.map((file) => ({
    path: file.path,
    bytes: Buffer.from(file.data, 'base64'),
    executable: file.executable === true,
  }))
}

/** An offer of one item from one paired machine. */
type Offer = { connectionId: string; machineName: string; version: AgentSyncVersion }

/** A file that a take changed here. */
type TakenFile = AgentSyncTaken['files'][number]

/** A file of a runtime's setup as a person reads it: from the agents' folder in BuildDog's setup. */
function takenFile(entry: SyncRuntime, root: string, path: string, platform: NodeJS.Platform): TakenFile {
  return { path: onDisk(root, path, platform), name: `${entry.folder}/${path}` }
}

/** What an item waits on the person for, with one paired machine, or null when it does not wait. */
function waitingOn(settling: Settling): 'source' | 'conflict' | null {
  if (settling === 'choose') return 'source'
  return settling === 'conflict' ? 'conflict' : null
}

/** How long after a paired machine read from this one that its versions are asked for again. */
const RECHECK_MS = 3_000

export function createAgentSyncService(options: AgentSyncServiceOptions): AgentSyncService {
  const words = copy.server.agentSync
  const store = options.store ?? createAgentSyncStore(options.dataDir, options.log)
  const context = options.pathContext ?? realPathContext
  const setupMode = options.setup ?? machineAgentSetup
  const now = options.now ?? Date.now
  const peers = () => options.peers?.() ?? null
  const listeners = new Set<(state: AgentSyncState) => void>()
  const takenListeners = new Set<(taken: AgentSyncTaken) => void>()
  const peerViews = new Map<string, PeerView>()
  /** What each runtime's setup holds, as it was last read. */
  const holds = new Map<string, AgentSyncHolds>()
  /** The items that are past the limits, as the last checksum found. */
  const tooLarge = new Set<string>()
  /** Why the last update of an item from another machine was not taken, until one is. */
  const problems = new Map<string, string>()
  /** What the last read of each runtime's setup kept of its files, so that a check reads only what changed. */
  const fileCaches = new Map<string, SetupFileCache>()
  function fileCacheOf(entry: SyncRuntime): SetupFileCache {
    let cache = fileCaches.get(entry.item)
    if (!cache) fileCaches.set(entry.item, (cache = createSetupFileCache()))
    return cache
  }
  let timer: ReturnType<typeof setInterval> | null = null
  let recheck: ReturnType<typeof setTimeout> | null = null
  let stopReached: (() => void) | null = null

  // One change at a time: a checksum, an apply and a settings change each read
  // the record and write it whole. Nothing in here waits on another machine.
  let chain: Promise<unknown> = Promise.resolve()
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const run = chain.then(work, work)
    chain = run.catch(() => undefined)
    return run
  }

  const refuse = <C extends string>(code: C, text: string): Refused<C> => ({ ok: false, code, message: text })

  /** The runtimes whose agents use their BuildDog folders here, with those folders. */
  function builddogFolders(): Array<{ entry: SyncRuntime; root: string }> {
    const ctx = context()
    return SYNC_RUNTIMES.flatMap((entry) => {
      const root = syncedFolder(entry, ctx)
      return root ? [{ entry, root }] : []
    })
  }

  /**
   * Whether this machine can sync at all: it uses BuildDog's own setup, and
   * some runtime's agents use their BuildDog folder here. A machine whose
   * agents use the person's global folders does not sync, so that a global
   * setup is never offered or taken. The one place that says so: every read,
   * offer and write asks it, the last of them just before it writes.
   */
  function available(): boolean {
    return setupMode() !== 'global' && builddogFolders().length > 0
  }

  /** The runtimes that this machine syncs, with their BuildDog folders. None while sync is not available. */
  function synced(): Array<{ entry: SyncRuntime; root: string }> {
    return available() ? builddogFolders() : []
  }

  function syncOn(record: AgentSyncRecord = store.read()): boolean {
    return record.enabled && available()
  }

  function peerList() {
    return peers()?.list() ?? []
  }

  function rootOf(entry: SyncRuntime): string | null {
    return available() ? syncedFolder(entry, context()) : null
  }

  /** The paired machines that this machine syncs an item with, and what each has of it. */
  function offersOf(item: string, setups: boolean): Offer[] {
    const names = new Map(peerList().map((peer) => [peer.id, peer.machineName]))
    const found: Offer[] = []
    for (const [connectionId, view] of peerViews) {
      const machineName = names.get(connectionId)
      const version = view.adverts.get(item)
      if (view.setups === setups && machineName !== undefined && version)
        found.push({ connectionId, machineName, version })
    }
    return found
  }

  /** The offer this machine takes of an item: the latest of those that win over its own, or none. */
  function bestOffer(item: string, setups: boolean, local: AgentSyncVersion | null): Offer | null {
    if (tooLarge.has(item)) return null
    const winning = offersOf(item, setups).filter((offer) => takesOver(local, offer.version))
    const latest = winning.filter((offer) => !winning.some((other) => descendsFrom(other.version, offer.version)))
    return latest.sort((a, b) => b.version.at - a.version.at)[0] ?? null
  }

  function peerStates(item: string, local: AgentSyncVersion | null): AgentSyncPeerState[] {
    return offersOf(item, true).map((offer) => {
      // A setup past the limits is not synced, so it waits on no one.
      const waiting = tooLarge.has(item) ? null : waitingOn(settleWith(local, offer.version))
      return {
        machineName: offer.machineName,
        same: local !== null && offer.version.checksum === local.checksum,
        newer: takesOver(local, offer.version),
        ...(waiting ? { waiting } : {}),
      }
    })
  }

  function describe(record: AgentSyncRecord = store.read()): AgentSyncState {
    const on = syncOn(record)
    const ctx = context()
    const items: AgentSyncItemState[] = synced().map(({ entry, root }) => {
      const version = record.versions[entry.item] ?? null
      const problem = problems.get(entry.item)
      return {
        item: entry.item,
        runtime: entry.runtime,
        folder: fromHome(root, ctx),
        version,
        holds: holds.get(entry.runtime) ?? null,
        peers: on ? peerStates(entry.item, version) : [],
        ...(tooLarge.has(entry.item) ? { tooLarge: true } : {}),
        ...(on && problem ? { problem } : {}),
      }
    })
    return { enabled: record.enabled, available: available(), items }
  }

  function emit(): void {
    if (listeners.size === 0) return
    const state = describe()
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch (error) {
        options.log?.(`A listener to agent sync failed: ${message(error)}`)
      }
    }
  }

  /** What this machine offers its paired machines: each item's version that it has, but a setup past the limits. */
  function adverts(record: AgentSyncRecord): AgentSyncAdvert[] {
    const items: AgentSyncAdvert[] = []
    for (const { entry } of synced()) {
      const setup = record.versions[entry.item]
      if (setup && !tooLarge.has(entry.item))
        items.push({ item: entry.item, kind: 'setup', runtime: entry.runtime, version: setup })
      const item = entry.instructions.item
      const instructions = record.versions[item]
      if (instructions) items.push({ item, kind: 'instructions', runtime: entry.runtime, version: instructions })
    }
    return items
  }

  /**
   * Ask the paired machines again shortly. A machine that read something from
   * this one is taking it, and it asks over its own connection, so the take
   * is given a moment to finish before its versions are asked for.
   */
  function recheckSoon(): void {
    const delay = options.recheckMs === undefined ? RECHECK_MS : options.recheckMs
    if (delay === null || recheck) return
    recheck = setTimeout(() => {
      recheck = null
      void checkPeers()
    }, delay)
    recheck.unref?.()
  }

  /**
   * Read one runtime's setup, and record a new version when its checksum
   * differs from the one this machine has. With `record` null, only what it
   * holds is read. Answers its files, or null when it is past the limits;
   * `changed` says the record moved.
   */
  async function checksumSetup(
    entry: SyncRuntime,
    root: string,
    record: AgentSyncRecord | null,
  ): Promise<{ files: SetupFile[] | null; links: string[]; changed: boolean }> {
    const ctx = context()
    const read = await readSetup(entry, root, ctx.platform, { cache: fileCacheOf(entry) })
    if (!read.ok) {
      tooLarge.add(entry.item)
      return { files: null, links: [], changed: false }
    }
    const links = read.links
    tooLarge.delete(entry.item)
    holds.set(entry.runtime, read.holds)
    if (!record) return { files: read.files, links, changed: false }
    // A take that stopped part way left the folder half written: that is not an edit here, and it waits for the retry.
    if (record.pending.includes(entry.item)) return { files: read.files, links, changed: false }
    const known = record.versions[entry.item] ?? null
    // A setup that was never synced and holds nothing has no version, so it takes whatever another machine has.
    // One that was synced and is now empty is a new version, so the deletion reaches the other machines.
    if (read.files.length === 0 && !known) return { files: read.files, links, changed: false }
    const checksum = setupChecksum(read.files, ctx.home)
    if (known?.checksum === checksum) return { files: read.files, links, changed: false }
    record.versions[entry.item] = nextVersion(known, checksum, now())
    return { files: read.files, links, changed: true }
  }

  /** Read one instructions file, for an older machine, and record a new version when it changed. */
  async function checksumInstructions(
    entry: SyncRuntime,
    root: string,
    record: AgentSyncRecord,
  ): Promise<{ text: string | null; changed: boolean; unsyncable?: 'too_large' | 'not_text' }> {
    const item = entry.instructions.item
    let bytes: Buffer
    try {
      const path = onDisk(root, entry.instructions.fileName, context().platform)
      const info = await stat(path)
      if (!info.isFile()) return { text: null, changed: false }
      if (info.size > AGENT_SYNC_MAX_BYTES) return { text: null, changed: false, unsyncable: 'too_large' }
      bytes = await readFile(path)
    } catch {
      return { text: null, changed: false }
    }
    if (bytes.length > AGENT_SYNC_MAX_BYTES) return { text: null, changed: false, unsyncable: 'too_large' }
    const text = utf8Text(bytes)
    if (text === null) return { text: null, changed: false, unsyncable: 'not_text' }
    const checksum = checksumOf(bytes)
    const known = record.versions[item] ?? null
    if (known?.checksum === checksum) return { text, changed: false }
    record.versions[item] = nextVersion(known, checksum, now())
    return { text, changed: true }
  }

  /** Take a checksum of every setup and instructions file. With sync off, only read what each setup holds. */
  async function checksumAllNow(): Promise<boolean> {
    const record = cloneRecord(store.read())
    const on = syncOn(record)
    let changed = false
    for (const { entry, root } of synced()) {
      if ((await checksumSetup(entry, root, on ? record : null)).changed) changed = true
      if (on && (await checksumInstructions(entry, root, record)).changed) changed = true
    }
    if (changed) store.write(record)
    return changed
  }

  function snapshot(): Promise<void> {
    return serial(async () => {
      await checksumAllNow()
      emit()
    })
  }

  async function askVersions(peer: AgentSyncPeer): Promise<void> {
    const reach = peers()
    if (!reach) return
    // The far BuildDog holds the same rule; asking without the grant would only be refused there.
    if (!pairingMayReadInstructions(peer.scopes)) {
      peerViews.delete(peer.id)
      return
    }
    try {
      const answer = await reach.ask(peer.id, async (client) => {
        // A BuildDog from before sync: nothing to ask, and nothing to say about it.
        if (!client.supports(STUDIO_AGENT_SYNC_CAPABILITY)) return null
        const setups = client.supports(STUDIO_AGENT_SYNC_SETUPS_CAPABILITY)
        // A machine that syncs setups, over a pairing that may not read them, is not synced with.
        if (setups && !pairingMayReadSetups(peer.scopes)) return null
        return { setups, versions: await client.request('agentSync.versions', {}) }
      })
      if (!answer || answer.versions.enabled !== true) peerViews.delete(peer.id)
      else peerViews.set(peer.id, { setups: answer.setups, adverts: readAdverts(answer.versions.items, answer.setups) })
    } catch (error) {
      // Away, or refused: what it last said stands until it answers again.
      options.log?.(`Could not ask ${peer.machineName} about agent sync: ${message(error)}`)
    }
  }

  /** Where a paired machine has the same contents under another id, both take one id (sync-versions.ts). */
  async function alignWithPeers(): Promise<void> {
    const record = cloneRecord(store.read())
    if (!syncOn(record)) return
    let changed = false
    for (const view of peerViews.values())
      for (const [item, theirs] of view.adverts) {
        const mine = record.versions[item]
        const aligned = mine ? alignedVersion(mine, theirs) : null
        if (!aligned) continue
        record.versions[item] = aligned
        changed = true
      }
    if (changed) store.write(record)
  }

  async function checkPeers(connectionId?: string): Promise<void> {
    if (!syncOn()) return
    const list = peerList()
    for (const id of [...peerViews.keys()]) if (!list.some((peer) => peer.id === id)) peerViews.delete(id)
    await Promise.all(
      list.filter((peer) => connectionId === undefined || peer.id === connectionId).map((peer) => askVersions(peer)),
    )
    await serial(alignWithPeers)
    await takeUpdates()
    emit()
  }

  /** Take every update that a paired machine offers, and say once which files that changed here, for each machine. */
  async function takeUpdates(): Promise<void> {
    const taken = new Map<string, Taken>()
    for (const { entry } of synced()) {
      if (!syncOn()) break
      const setup = bestOffer(entry.item, true, store.read().versions[entry.item] ?? null)
      if (setup) noteTaken(taken, setup, await takeSetup(entry, setup))
      const item = entry.instructions.item
      const instructions = bestOffer(item, false, store.read().versions[item] ?? null)
      if (instructions)
        noteTaken(taken, instructions, { files: await takeInstructions(entry, instructions), kept: false })
    }
    tellTaken(taken)
  }

  /** What takes from one machine changed here, and whether any kept what it replaced. */
  /** What a take wrote. `changed` says that the other machine's setup was not the one that the person compared. */
  type Taken = { files: TakenFile[]; kept: boolean; changed?: true }

  function noteTaken(taken: Map<string, Taken>, offer: Offer, take: Taken): void {
    if (take.files.length === 0) return
    const before = taken.get(offer.machineName)
    taken.set(offer.machineName, {
      files: [...(before?.files ?? []), ...take.files],
      kept: (before?.kept ?? false) || take.kept,
    })
  }

  /** Say once for each machine which files the takes from it changed here. */
  function tellTaken(taken: Map<string, Taken>): void {
    for (const [machineName, { files, kept }] of taken) {
      options.log?.(`Took ${files.map((file) => file.name).join(', ')} from ${machineName}.`)
      for (const listener of [...takenListeners]) {
        try {
          listener({ machineName, files, ...(kept ? { kept: true } : {}) })
        } catch (error) {
          options.log?.(`A listener to agent sync failed: ${message(error)}`)
        }
      }
    }
  }

  function failed(item: string, offer: Offer, text: string): void {
    problems.set(item, text)
    options.log?.(`Did not take ${item} from ${offer.machineName}: ${text}`)
  }

  /**
   * Take one runtime's setup from a paired machine. Step one, inside `serial`:
   * read this machine's setup and judge the offer against it. Step two,
   * outside it: read the other machine's setup and check its checksum. Step
   * three, inside it again: read this machine's setup once more, judge again,
   * and write. Answers the files that the write changed here.
   */
  async function takeSetup(
    entry: SyncRuntime,
    offer: Offer,
    /** Whether this machine still takes the other's version over its own; an update, unless the person said. */
    wants: (local: AgentSyncVersion | null, theirs: AgentSyncVersion) => boolean = takesOver,
    /** The checksum of the setup that the person compared; another one is not taken. */
    compared?: string,
  ): Promise<Taken> {
    const none: Taken = { files: [], kept: false }
    const wanted = await serial(async () => {
      const root = rootOf(entry)
      const record = cloneRecord(store.read())
      if (!root || !syncOn(record)) return false
      if ((await checksumSetup(entry, root, record)).changed) store.write(record)
      return wants(record.versions[entry.item] ?? null, offer.version)
    })
    if (!wanted) return none

    const read = await readPeerSetup(entry, offer)
    if (!read.ok) {
      failed(entry.item, offer, read.message)
      return none
    }
    const arrived = read.setup
    if (compared !== undefined && arrived.version.checksum !== compared) return { ...none, changed: true }

    return serial(async (): Promise<Taken> => {
      const root = rootOf(entry)
      const record = cloneRecord(store.read())
      if (!root || !syncOn(record)) return none
      const held = await checksumSetup(entry, root, record)
      if (held.changed) store.write(record)
      const local = record.versions[entry.item] ?? null
      // A change here since step one, which this machine no longer takes the other's over, is kept.
      if (!wants(local, arrived.version)) return none
      // A setup past the limits here cannot be kept before it is written over, so it is not written over.
      if (!held.files) return none
      // Checked again just before the write: a machine that stopped syncing during the read (its agents moved to
      // their global folders) is not written to.
      if (!syncOn() || rootOf(entry) !== root) return none
      const ctx = context()
      // What the take writes is read in full next time, whatever its times say.
      fileCaches.delete(entry.item)
      let written: string[]
      let kept: string | null = null
      try {
        // An edit made here that loses to one made apart from it is kept beside the record before it is written over.
        if (held.files && local && relateVersions(local, arrived.version) === 'conflict') {
          kept = await keepReplacedFiles({
            dataDir: options.dataDir(),
            entry,
            local: held.files,
            arrived: arrived.files,
            homes: { from: arrived.home, to: ctx.home },
            at: now(),
          })
          if (kept) options.log?.(`Kept what ${offer.machineName} replaced of ${entry.item} in ${kept}.`)
        }
        written = await applySetup({
          entry,
          root,
          context: ctx,
          from: arrived.home,
          files: arrived.files,
          links: arrived.links ?? [],
        })
      } catch (error) {
        if (!record.pending.includes(entry.item)) record.pending.push(entry.item)
        store.write(record)
        failed(entry.item, offer, words.cannotWrite(message(error)))
        return none
      }
      record.pending = record.pending.filter((item) => item !== entry.item)
      // The version keeps the time of the edit that it carries, so a machine that takes an older edit late does not
      // make it beat a newer one.
      record.versions[entry.item] = takenVersion(local, arrived.version, arrived.version.at)
      // What the setup holds now, and whether it reads back as the same setup here.
      const after = await checksumSetup(entry, root, null)
      if (after.files && after.files.length > 0 && setupChecksum(after.files, ctx.home) !== arrived.version.checksum)
        options.log?.(`${entry.item} from ${offer.machineName} reads back with another checksum here.`)
      problems.delete(entry.item)
      store.write(record)
      return { files: written.map((path) => takenFile(entry, root, path, ctx.platform)), kept: kept !== null }
    })
  }

  /** Read one runtime's setup from a paired machine, and check that its files are the version that it says. */
  async function readPeerSetup(
    entry: SyncRuntime,
    offer: Offer,
  ): Promise<{ ok: true; setup: AgentSyncSetup } | { ok: false; message: string }> {
    const reach = peers()
    if (!reach) return { ok: false, message: words.unknownMachine(offer.machineName) }
    let setup: AgentSyncSetup | null
    try {
      setup = readAgentSyncSetup(
        await reach.ask(offer.connectionId, (client) => client.request('agentSync.readSetup', { item: entry.item })),
      )
    } catch (error) {
      return { ok: false, message: words.cannotRead(offer.machineName, message(error)) }
    }
    if (!setup || setupChecksum(filesOf(setup), setup.home) !== setup.version.checksum)
      return { ok: false, message: words.machineChanged(offer.machineName) }
    return { ok: true, setup }
  }

  /** Whether an item still waits on the person with the version that a paired machine holds. */
  const waitsFor = (item: string) => (local: AgentSyncVersion | null, theirs: AgentSyncVersion) =>
    !tooLarge.has(item) && waitingOn(settleWith(local, theirs)) !== null

  /**
   * Keep this machine's setup over the one that a paired machine holds: a new
   * version that descends from both, which that machine takes as an update.
   * Its files that this loses are kept here first. Answers whether it settled.
   */
  async function keepOwnSetup(entry: SyncRuntime, offer: Offer): Promise<AgentSyncResult<boolean>> {
    const read = await readPeerSetup(entry, offer)
    if (!read.ok) return refuse('unavailable', read.message)
    const theirs = read.setup
    return serial(async () => {
      const root = rootOf(entry)
      const record = cloneRecord(store.read())
      if (!root || !syncOn(record)) return refuse('unavailable', words.syncOff)
      // A take that stopped part way left a mix of both sides here, which is no side to keep. Its retry is to take theirs.
      if (record.pending.includes(entry.item)) return refuse('unavailable', words.takeStoppedPartWay)
      const held = await checksumSetup(entry, root, record)
      if (!held.files) return refuse('unavailable', words.setupTooLarge)
      const local = record.versions[entry.item] ?? null
      if (!local || !waitsFor(entry.item)(local, theirs.version)) {
        if (held.changed) store.write(record)
        return { ok: true as const, value: false }
      }
      const ctx = context()
      const kept = await keepReplacedFiles({
        dataDir: options.dataDir(),
        entry,
        local: filesOf(theirs).map((file) => ({ ...file, bytes: rewriteHome(file.bytes, theirs.home, ctx.home) })),
        arrived: held.files.map((file) => ({ path: file.path, data: file.bytes.toString('base64') })),
        homes: { from: ctx.home, to: ctx.home },
        at: now(),
      })
      if (kept) options.log?.(`Kept what ${entry.item} on ${offer.machineName} loses in ${kept}.`)
      record.versions[entry.item] = settledVersion(local, theirs.version, now())
      problems.delete(entry.item)
      store.write(record)
      return { ok: true as const, value: true }
    })
  }

  async function compare(input: {
    item: string
    machineName: string
  }): Promise<AgentSyncResult<AgentSyncCompare, 'not_found'>> {
    const entry = setupRuntimeOf(input.item)
    const root = entry ? rootOf(entry) : null
    if (!entry || !root || !syncOn()) return refuse('not_found', words.unknownItem)
    const offer = offersOf(entry.item, true).find((each) => each.machineName === input.machineName)
    if (!offer) return refuse('not_found', words.unknownMachine(input.machineName))
    const read = await readPeerSetup(entry, offer)
    if (!read.ok) return refuse('unavailable', read.message)
    const theirs = read.setup
    const mine = await serial(() => checksumSetup(entry, root, null))
    if (!mine.files) return refuse('unavailable', words.setupTooLarge)
    const home = context().home
    const ours = new Map(mine.files.map((file) => [file.path, file.bytes]))
    const others = new Map(
      filesOf(theirs).map((file) => [file.path, rewriteHome(file.bytes, theirs.home, home)] as const),
    )
    const files: AgentSyncCompare['files'] = []
    for (const path of [...new Set([...ours.keys(), ...others.keys()])].sort()) {
      const here = ours.get(path) ?? null
      const there = others.get(path) ?? null
      if (here && there && here.equals(there)) continue
      const hereText = here ? utf8Text(here) : null
      const thereText = there ? utf8Text(there) : null
      const text = (here === null || hereText !== null) && (there === null || thereText !== null)
      files.push(text ? { path, mine: hereText, theirs: thereText } : { path, mine: null, theirs: null, notText: true })
    }
    return { ok: true, value: { files, theirs: theirs.version.checksum } }
  }

  async function settle(input: AgentSyncSettle): Promise<AgentSyncResult<AgentSyncState, 'not_found'>> {
    const entry = setupRuntimeOf(input.item)
    if (!entry || !syncOn()) return refuse('not_found', words.unknownItem)
    const offer = offersOf(entry.item, true).find((each) => each.machineName === input.machineName)
    if (!offer) return refuse('not_found', words.unknownMachine(input.machineName))
    // A setup past the limits is not synced, so no answer changes it.
    const root = rootOf(entry)
    if (!root || !(await serial(() => checksumSetup(entry, root, null))).files)
      return refuse('unavailable', words.setupTooLarge)
    if (input.keep === 'mine') {
      const kept = await keepOwnSetup(entry, offer)
      if (!kept.ok) return kept
    } else {
      problems.delete(entry.item)
      // The person just chose this, so nothing is said about the files that it changed: only the log has them.
      const taken = await takeSetup(entry, offer, waitsFor(entry.item), input.compared)
      if (taken.changed) return refuse('unavailable', words.changedSinceCompared(offer.machineName))
      if (taken.files.length > 0)
        options.log?.(`Took ${taken.files.map((file) => file.name).join(', ')} from ${offer.machineName}.`)
      const problem = problems.get(entry.item)
      if (problem) return refuse('unavailable', problem)
      if (tooLarge.has(entry.item)) return refuse('unavailable', words.setupTooLarge)
    }
    emit()
    // Either answer read the other machine's setup, so that machine asks this one again soon and takes the answer.
    return { ok: true, value: describe() }
  }

  /** Take one instructions file from an older machine, in the same three steps as a setup, and answer it if it changed. */
  async function takeInstructions(entry: SyncRuntime, offer: Offer): Promise<TakenFile[]> {
    const item = entry.instructions.item
    const wanted = await serial(async () => {
      const root = rootOf(entry)
      const record = cloneRecord(store.read())
      if (!root || !syncOn(record)) return false
      const read = await checksumInstructions(entry, root, record)
      if (read.changed) store.write(record)
      return !read.unsyncable && takesOver(record.versions[item] ?? null, offer.version)
    })
    if (!wanted) return []

    const reach = peers()
    if (!reach) return []
    let side: AgentSyncSide
    try {
      const answer = await reach.ask(offer.connectionId, (client) => client.request('agentSync.read', { item }))
      const version = readAgentSyncVersion(answer.version)
      if (
        !version ||
        typeof answer.text !== 'string' ||
        Buffer.byteLength(answer.text) > AGENT_SYNC_MAX_BYTES ||
        checksumOf(Buffer.from(answer.text, 'utf8')) !== version.checksum
      ) {
        failed(entry.item, offer, words.machineChanged(offer.machineName))
        return []
      }
      side = { text: answer.text, version }
    } catch (error) {
      failed(entry.item, offer, words.cannotRead(offer.machineName, message(error)))
      return []
    }

    return serial(async (): Promise<TakenFile[]> => {
      const root = rootOf(entry)
      const record = cloneRecord(store.read())
      if (!root || !syncOn(record)) return []
      const read = await checksumInstructions(entry, root, record)
      if (read.changed) store.write(record)
      const local = record.versions[item] ?? null
      if (read.unsyncable || !takesOver(local, side.version)) return []
      if (!syncOn() || rootOf(entry) !== root) return []
      const platform = context().platform
      const path = onDisk(root, entry.instructions.fileName, platform)
      fileCaches.delete(entry.item)
      try {
        await mkdir(dirname(path), { recursive: true })
        await writeFileAtomic(path, side.text)
      } catch (error) {
        failed(entry.item, offer, words.cannotWrite(message(error)))
        return []
      }
      record.versions[item] = takenVersion(local, side.version, side.version.at)
      problems.delete(entry.item)
      store.write(record)
      return read.text === side.text ? [] : [takenFile(entry, root, entry.instructions.fileName, platform)]
    })
  }

  function startTimer(): void {
    if (timer) return
    timer = setInterval(() => {
      // Read every file in full once a day, for an edit that a file system's times did not show.
      fileCaches.clear()
      void snapshot().then(() => checkPeers())
    }, options.dailyMs ?? DAY_MS)
    timer.unref?.()
  }

  return {
    available,

    state() {
      return serial(async () => {
        await checksumAllNow()
        return describe()
      })
    },

    setSettings(patch) {
      return serial(async () => {
        const before = store.read()
        const record = cloneRecord(before)
        if (patch.enabled === true && !available())
          return refuse('unavailable', setupMode() === 'global' ? words.globalSetup : words.notAvailable)
        if (patch.enabled !== undefined) record.enabled = patch.enabled
        store.write(record)
        const turnedOn = syncOn(record) && !before.enabled
        if (!record.enabled) {
          peerViews.clear()
          problems.clear()
        }
        // Turned on: what is there now is the version this machine has.
        if (turnedOn) await checksumAllNow()
        emit()
        // What the paired machines have is asked once the answer is back, not before it.
        if (turnedOn) void checkPeers()
        return { ok: true as const, value: describe() }
      })
    },

    versions() {
      return serial(async () => {
        if (!syncOn()) return { enabled: false, items: [] }
        // The folders are read first, so that an edit since the last read is offered when a paired machine asks.
        if (await checksumAllNow()) emit()
        return { enabled: true, items: adverts(store.read()) }
      })
    },

    read(item) {
      const answer = serial(async () => {
        const record = cloneRecord(store.read())
        if (!syncOn(record)) return refuse('not_found', words.syncOff)
        const entry = instructionsRuntimeOf(item)
        const root = entry ? rootOf(entry) : null
        if (!entry || !root) return refuse('not_found', words.unknownItem)
        // The text and the version it is must agree, so the file is read once and checked here.
        const read = await checksumInstructions(entry, root, record)
        if (read.changed) {
          store.write(record)
          emit()
        }
        if (read.unsyncable === 'too_large') return refuse('too_large', words.tooLarge)
        if (read.unsyncable === 'not_text') return refuse('not_found', words.notText)
        const version = record.versions[item]
        if (read.text === null || !version) return refuse('not_found', words.noFile)
        return { ok: true as const, value: { text: read.text, version } }
      })
      void answer.then(
        // The other machine is taking it: what it has is asked again once it has.
        (served) => {
          if (served.ok) recheckSoon()
        },
        () => undefined,
      )
      return answer
    },

    readSetup(item) {
      const answer = serial(async () => {
        const record = cloneRecord(store.read())
        if (!syncOn(record)) return refuse('not_found', words.syncOff)
        const entry = setupRuntimeOf(item)
        const root = entry ? rootOf(entry) : null
        if (!entry || !root) return refuse('not_found', words.unknownItem)
        // The files and the version they are must agree, so the setup is read once and checked here.
        const read = await checksumSetup(entry, root, record)
        if (read.changed) {
          store.write(record)
          emit()
        }
        if (!read.files) return refuse('too_large', words.setupTooLarge)
        const version = record.versions[item]
        if (!version) return refuse('not_found', words.noFile)
        return {
          ok: true as const,
          value: {
            version,
            home: context().home,
            files: read.files.map((file) => ({
              path: file.path,
              data: file.bytes.toString('base64'),
              ...(file.executable ? { executable: true } : {}),
            })),
            ...(read.links.length > 0 ? { links: read.links } : {}),
          },
        }
      })
      void answer.then(
        // The other machine is taking it: what it has is asked again once it has.
        (served) => {
          if (served.ok) recheckSoon()
        },
        () => undefined,
      )
      return answer
    },

    settle,
    compare,
    snapshot,
    checkPeers,

    beforeAgentLaunch() {
      // Read with sync off too, so that a change is heard by the chats' containers, which take the setup whatever
      // sync says (container-setups.ts). With sync off, nothing is recorded or offered.
      if (!available()) return
      void snapshot().catch((error: unknown) =>
        options.log?.(`Agent sync could not read the setups: ${message(error)}`),
      )
    },

    onChanged(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    onTaken(listener) {
      takenListeners.add(listener)
      return () => void takenListeners.delete(listener)
    },

    start() {
      if (!stopReached) {
        const reach = peers()
        stopReached =
          reach?.onReached?.((connectionId) => {
            void checkPeers(connectionId)
          }) ?? null
      }
      startTimer()
      if (syncOn()) void snapshot().then(() => checkPeers())
    },

    stop() {
      if (timer) clearInterval(timer)
      timer = null
      if (recheck) clearTimeout(recheck)
      recheck = null
      stopReached?.()
      stopReached = null
    },
  }
}

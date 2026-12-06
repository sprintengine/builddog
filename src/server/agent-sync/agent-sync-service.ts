import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { dirname } from 'node:path'

import {
  AGENT_SYNC_MAX_BYTES,
  readAgentSyncVersion,
  type AgentSyncAdvert,
  type AgentSyncComparison,
  type AgentSyncIncoming,
  type AgentSyncItemState,
  type AgentSyncSettingsPatch,
  type AgentSyncSide,
  type AgentSyncState,
  type AgentSyncVersion,
} from '../../../packages/studio-protocol/src/agent-sync'
import { STUDIO_AGENT_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { copy } from '../../shared/copy'
import { normalizeTailnetScopes, tailnetScopeGrantsAccess } from '../../shared/tailnet'
import { writeFileAtomic } from '../platform/atomic-file'
import {
  INSTRUCTIONS_RUNTIMES,
  instructionsRuntimeOf,
  readCustomPath,
  resolveInstructionsPath,
  type InstructionsPathContext,
  type InstructionsRuntime,
} from './instruction-files'
import { createAgentSyncStore, type AgentSyncRecord, type AgentSyncStore } from './sync-store'
import { checksumOf, keptVersion, nextVersion, relateVersions, takenVersion } from './sync-versions'

// Sync of each agent runtime's global instructions file between a person's
// paired machines (owner's design, step one).
//
// Off until the person turns it on, on each machine. While it is on, this
// machine takes a checksum of each file when it starts, just before it
// launches an agent, and once a day; a checksum it has not seen is a new
// version (sync-versions.ts). There is no file watcher.
//
// Each machine says what it has when a paired machine asks (`versions`), and
// asks its paired machines in turn each time the mesh finds one reachable:
// the same check that keeps a machine's row in Settings right. It asks only
// a machine whose pairing lets it read that machine's workspaces, and only one
// whose BuildDog says `agent-sync`; an older one is skipped without a word. A
// version that descends from this machine's is an update, shown in Settings
// as a CLI update is, and taken without asking only when the person said so.
// One changed on both machines from the same point is a conflict, which waits
// for the person.
//
// Nothing another machine sends is written until this machine applies it: the
// file is read from that machine, its checksum checked, and written here in
// one step (a file beside it, then a rename), through a symbolic link to the
// file it points at. Each machine writes only its own files.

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
  pathContext?: () => InstructionsPathContext
  /** This machine's name, as the versions it makes record it. */
  machineName?: () => string
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => AgentSyncPeers | null
  store?: AgentSyncStore
  now?: () => number
  /** How often the files are read again without anything else asking. A day unless a test says. */
  dailyMs?: number
  log?: (message: string) => void
}

type AgentSyncCompareInput = { item: string; connectionId: string; checksum: string }
type AgentSyncApplyInput = AgentSyncCompareInput & {
  keep: 'incoming' | 'local'
  localChecksum?: string | null
}

export type AgentSyncService = {
  /** Sync on this machine, as Settings shows it. */
  state(): Promise<AgentSyncState>
  setSettings(patch: AgentSyncSettingsPatch): Promise<AgentSyncResult<AgentSyncState, 'invalid_params'>>
  /** What this machine has, for a paired machine: nothing while sync is off here. */
  versions(): Promise<{ enabled: boolean; items: AgentSyncAdvert[] }>
  /** One file as this machine has it, for a paired machine. */
  read(item: string): Promise<AgentSyncResult<AgentSyncSide, 'not_found' | 'too_large'>>
  compare(input: AgentSyncCompareInput): Promise<AgentSyncResult<AgentSyncComparison, 'not_found'>>
  apply(input: AgentSyncApplyInput): Promise<AgentSyncResult<AgentSyncState, 'not_found' | 'conflict'>>
  /** Take a checksum of every file now. */
  snapshot(): Promise<void>
  /** Ask the paired machines (or one) what they have now. */
  checkPeers(connectionId?: string): Promise<void>
  /** BuildDog is about to launch an agent: take a checksum of every file, without holding the launch up. */
  beforeAgentLaunch(): void
  /** Every change to the state. Returns the unsubscriber. */
  onChanged(listener: (state: AgentSyncState) => void): () => void
  /** Take the first checksums, ask the paired machines, and keep doing both daily. */
  start(): void
  stop(): void
}

const DAY_MS = 24 * 60 * 60_000

/** Whether a pairing lets this machine read the other's instructions: its workspace read, as `agentSync.*` asks. */
export function pairingMayReadInstructions(scopes: readonly string[]): boolean {
  return tailnetScopeGrantsAccess(new Set(normalizeTailnetScopes([...scopes])), 'workspace:read')
}

function realPathContext(): InstructionsPathContext {
  return { home: homedir(), env: process.env, platform: process.platform }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cloneRecord(record: AgentSyncRecord): AgentSyncRecord {
  return {
    enabled: record.enabled,
    autoApply: record.autoApply,
    paths: { ...record.paths },
    versions: { ...record.versions },
  }
}

/** Adverts as a paired machine sent them: only kinds and runtimes this build syncs, each read with care. */
function readAdverts(value: unknown): Map<string, AgentSyncVersion> {
  const adverts = new Map<string, AgentSyncVersion>()
  if (!Array.isArray(value)) return adverts
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const advert = entry as Record<string, unknown>
    if (typeof advert.item !== 'string' || !instructionsRuntimeOf(advert.item)) continue
    const version = readAgentSyncVersion(advert.version)
    if (version) adverts.set(advert.item, version)
  }
  return adverts
}

export function createAgentSyncService(options: AgentSyncServiceOptions): AgentSyncService {
  const words = copy.server.agentSync
  const store = options.store ?? createAgentSyncStore(options.dataDir, options.log)
  const context = options.pathContext ?? realPathContext
  const machineName = options.machineName ?? (() => hostname())
  const now = options.now ?? Date.now
  const peers = () => options.peers?.() ?? null
  const listeners = new Set<(state: AgentSyncState) => void>()
  /** What each paired machine last said it has, by pairing. Kept in memory only: it is asked again when reached. */
  const peerViews = new Map<string, Map<string, AgentSyncVersion>>()
  /** Items whose file is past the size that is synced, as the last checksum found. */
  const tooLarge = new Set<string>()
  let timer: ReturnType<typeof setInterval> | null = null
  let stopReached: (() => void) | null = null

  // One change at a time: a checksum, an apply and a settings change each read
  // the record and write it whole.
  let chain: Promise<unknown> = Promise.resolve()
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const run = chain.then(work, work)
    chain = run.catch(() => undefined)
    return run
  }

  const refuse = <C extends string>(code: C, text: string): Refused<C> => ({ ok: false, code, message: text })

  function pathOf(entry: InstructionsRuntime, record: AgentSyncRecord): string {
    return resolveInstructionsPath(entry, context(), record.paths[entry.runtime])
  }

  function peerList() {
    return peers()?.list() ?? []
  }

  /** The newer and conflicting versions paired machines offer of one item, against this machine's. */
  function incomingFor(item: string, local: AgentSyncVersion | null): AgentSyncIncoming[] {
    const names = new Map(peerList().map((peer) => [peer.id, peer.machineName]))
    const found: AgentSyncIncoming[] = []
    for (const [connectionId, adverts] of peerViews) {
      const machine = names.get(connectionId)
      const version = adverts.get(item)
      if (machine === undefined || !version) continue
      const relation = relateVersions(local, version)
      if (relation === 'newer' || relation === 'conflict')
        found.push({ connectionId, machineName: machine, version, conflict: relation === 'conflict' })
    }
    // Two machines offering the same version is one offer; a version another
    // offer already descends from is not worth taking first.
    return found.filter(
      (offer, index) =>
        found.findIndex((other) => other.version.checksum === offer.version.checksum) === index &&
        !found.some((other) => other !== offer && other.version.lineage.includes(offer.version.checksum)),
    )
  }

  async function exists(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isFile()
    } catch {
      return false
    }
  }

  async function describe(record: AgentSyncRecord = store.read()): Promise<AgentSyncState> {
    const items: AgentSyncItemState[] = []
    for (const entry of INSTRUCTIONS_RUNTIMES) {
      const custom = record.paths[entry.runtime] ?? null
      const path = pathOf(entry, record)
      const version = record.versions[entry.item] ?? null
      items.push({
        item: entry.item,
        kind: 'instructions',
        runtime: entry.runtime,
        path,
        defaultPath: entry.defaultPath(context()),
        customPath: custom,
        exists: await exists(path),
        version,
        incoming: record.enabled ? incomingFor(entry.item, version) : [],
        ...(tooLarge.has(entry.item) ? { tooLarge: true } : {}),
      })
    }
    return { enabled: record.enabled, autoApply: record.autoApply, items }
  }

  async function emit(): Promise<void> {
    if (listeners.size === 0) return
    const state = await describe()
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch (error) {
        options.log?.(`A listener to agent sync failed: ${message(error)}`)
      }
    }
  }

  /**
   * Read one file and record a new version when its checksum is one this
   * machine has not seen. Answers its text, or null when it is missing or too
   * large; `changed` says the record moved.
   */
  async function checksumItem(
    entry: InstructionsRuntime,
    record: AgentSyncRecord,
  ): Promise<{ text: string | null; changed: boolean }> {
    const path = pathOf(entry, record)
    let bytes: Buffer
    try {
      const info = await stat(path)
      if (!info.isFile()) return { text: null, changed: false }
      if (info.size > AGENT_SYNC_MAX_BYTES) {
        tooLarge.add(entry.item)
        return { text: null, changed: false }
      }
      bytes = await readFile(path)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') options.log?.(`Could not read ${path}: ${message(error)}`)
      return { text: null, changed: false }
    }
    tooLarge.delete(entry.item)
    const checksum = checksumOf(bytes)
    const known = record.versions[entry.item] ?? null
    if (known?.checksum === checksum) return { text: bytes.toString('utf8'), changed: false }
    record.versions[entry.item] = nextVersion(known, checksum, machineName(), now())
    return { text: bytes.toString('utf8'), changed: true }
  }

  async function checksumAllNow(): Promise<boolean> {
    const record = cloneRecord(store.read())
    if (!record.enabled) return false
    let changed = false
    for (const entry of INSTRUCTIONS_RUNTIMES) if ((await checksumItem(entry, record)).changed) changed = true
    if (changed) store.write(record)
    return changed
  }

  function snapshot(): Promise<void> {
    return serial(async () => {
      if (await checksumAllNow()) await emit()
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
        return client.request('agentSync.versions', {})
      })
      if (!answer || answer.enabled !== true) peerViews.delete(peer.id)
      else peerViews.set(peer.id, readAdverts(answer.items))
    } catch (error) {
      // Away, or refused: what it last said stands until it answers again.
      options.log?.(`Could not ask ${peer.machineName} about agent sync: ${message(error)}`)
    }
  }

  async function checkPeers(connectionId?: string): Promise<void> {
    if (!store.read().enabled) return
    const list = peerList()
    for (const id of [...peerViews.keys()]) if (!list.some((peer) => peer.id === id)) peerViews.delete(id)
    await Promise.all(
      list.filter((peer) => connectionId === undefined || peer.id === connectionId).map((peer) => askVersions(peer)),
    )
    await serial(async () => {
      await autoApplyNow()
    })
    await emit()
  }

  /** Take each plain update without asking, where the person said so. A conflict is never taken this way. */
  async function autoApplyNow(): Promise<void> {
    const record = store.read()
    if (!record.enabled || !record.autoApply) return
    for (const entry of INSTRUCTIONS_RUNTIMES) {
      const update = incomingFor(entry.item, record.versions[entry.item] ?? null).find((offer) => !offer.conflict)
      if (!update) continue
      const applied = await applyNow({
        item: entry.item,
        connectionId: update.connectionId,
        checksum: update.version.checksum,
        keep: 'incoming',
      })
      if (!applied.ok) options.log?.(`Could not take ${entry.item} from ${update.machineName}: ${applied.message}`)
    }
  }

  /** One file as a paired machine has it now, checked against the version it says it is. */
  async function readFromPeer(offer: AgentSyncIncoming, item: string): Promise<AgentSyncResult<AgentSyncSide>> {
    const reach = peers()
    if (!reach) return refuse('unavailable', words.unknownMachine)
    try {
      const side = await reach.ask(offer.connectionId, async (client) => {
        if (!client.supports(STUDIO_AGENT_SYNC_CAPABILITY)) throw new Error(words.machineNeedsUpdate(offer.machineName))
        return client.request('agentSync.read', { item })
      })
      const version = readAgentSyncVersion(side.version)
      if (!version || typeof side.text !== 'string' || checksumOf(Buffer.from(side.text, 'utf8')) !== version.checksum)
        return refuse('unavailable', words.machineChanged(offer.machineName))
      return { ok: true, value: { text: side.text, version } }
    } catch (error) {
      return refuse('unavailable', words.cannotRead(offer.machineName, message(error)))
    }
  }

  /** Replace this machine's file whole, through a symbolic link to what it points at, keeping its mode. */
  async function writeInstructions(path: string, text: string): Promise<void> {
    let target = path
    try {
      target = await realpath(path)
    } catch {
      // Not there yet: a new file in the runtime's folder.
    }
    await mkdir(dirname(target), { recursive: true })
    let mode: number | undefined
    try {
      mode = (await stat(target)).mode & 0o777
    } catch {
      mode = undefined
    }
    await writeFileAtomic(target, text, mode === undefined ? {} : { mode, exactMode: true })
  }

  async function applyNow(
    input: AgentSyncApplyInput,
  ): Promise<AgentSyncResult<AgentSyncState, 'not_found' | 'conflict'>> {
    const record = cloneRecord(store.read())
    if (!record.enabled) return refuse('unavailable', words.syncOff)
    const entry = instructionsRuntimeOf(input.item)
    if (!entry) return refuse('not_found', words.unknownItem)
    // This machine's file as it is now: a hand edit since the last checksum is
    // a version of its own, and changes what the offer is against.
    const local = await checksumItem(entry, record)
    if (local.changed) store.write(record)
    const localVersion = record.versions[entry.item] ?? null
    if (input.localChecksum !== undefined) {
      const seen = local.text === null ? null : (localVersion?.checksum ?? null)
      if (seen !== input.localChecksum) return refuse('conflict', words.changedSince)
    }
    const offer = incomingFor(entry.item, localVersion).find(
      (candidate) => candidate.connectionId === input.connectionId && candidate.version.checksum === input.checksum,
    )
    if (!offer) {
      const machine = peerList().find((peer) => peer.id === input.connectionId)?.machineName
      return refuse('not_found', machine ? words.notOffered(machine) : words.unknownMachine)
    }
    if (input.keep === 'local') {
      if (!offer.conflict || !localVersion || local.text === null) return refuse('conflict', words.notAConflict)
      record.versions[entry.item] = keptVersion(localVersion, offer.version, machineName(), now())
      store.write(record)
      await emit()
      return { ok: true, value: await describe(record) }
    }
    const read = await readFromPeer(offer, entry.item)
    if (!read.ok) return read
    if (read.value.version.checksum !== offer.version.checksum)
      return refuse('conflict', words.machineChanged(offer.machineName))
    try {
      await writeInstructions(pathOf(entry, record), read.value.text)
    } catch (error) {
      return refuse('unavailable', words.cannotWrite(message(error)))
    }
    record.versions[entry.item] = takenVersion(localVersion, read.value.version)
    store.write(record)
    await emit()
    return { ok: true, value: await describe(record) }
  }

  function startTimers(): void {
    if (!timer) {
      timer = setInterval(() => {
        void snapshot().then(() => checkPeers())
      }, options.dailyMs ?? DAY_MS)
      timer.unref?.()
    }
  }

  return {
    state: () => describe(),

    setSettings(patch) {
      return serial(async () => {
        const before = store.read()
        const record = cloneRecord(before)
        if (patch.paths) {
          for (const [runtime, path] of Object.entries(patch.paths)) {
            if (!INSTRUCTIONS_RUNTIMES.some((entry) => entry.runtime === runtime))
              return refuse('invalid_params', words.unknownItem)
            if (path === null) {
              delete record.paths[runtime]
              continue
            }
            if (!readCustomPath(path, context())) return refuse('invalid_params', words.pathNotAbsolute)
            record.paths[runtime] = path.trim()
          }
        }
        if (patch.enabled !== undefined) record.enabled = patch.enabled
        if (patch.autoApply !== undefined) record.autoApply = patch.autoApply
        store.write(record)
        const turnedOn = record.enabled && !before.enabled
        if (!record.enabled) peerViews.clear()
        // Turned on, or pointed at another file: what is there now is the version this machine has.
        if (record.enabled && (turnedOn || patch.paths)) await checksumAllNow()
        await emit()
        // What the paired machines have is asked once the answer is back, not before it.
        if (turnedOn || (record.autoApply && !before.autoApply)) void checkPeers()
        return { ok: true as const, value: await describe() }
      })
    },

    async versions() {
      const record = store.read()
      if (!record.enabled) return { enabled: false, items: [] }
      const items: AgentSyncAdvert[] = []
      for (const entry of INSTRUCTIONS_RUNTIMES) {
        const version = record.versions[entry.item]
        if (!version || tooLarge.has(entry.item) || !(await exists(pathOf(entry, record)))) continue
        items.push({ item: entry.item, kind: 'instructions', runtime: entry.runtime, version })
      }
      return { enabled: true, items }
    },

    read(item) {
      return serial(async () => {
        const record = cloneRecord(store.read())
        if (!record.enabled) return refuse('not_found', words.syncOff)
        const entry = instructionsRuntimeOf(item)
        if (!entry) return refuse('not_found', words.unknownItem)
        // The text and the version it is must agree, so the file is read once and checked here.
        const read = await checksumItem(entry, record)
        if (read.changed) {
          store.write(record)
          await emit()
        }
        if (tooLarge.has(entry.item)) return refuse('too_large', words.tooLarge)
        const version = record.versions[entry.item]
        if (read.text === null || !version) return refuse('not_found', words.noFile)
        return { ok: true as const, value: { text: read.text, version } }
      })
    },

    compare(input) {
      return serial(async () => {
        const record = cloneRecord(store.read())
        if (!record.enabled) return refuse('unavailable', words.syncOff)
        const entry = instructionsRuntimeOf(input.item)
        if (!entry) return refuse('not_found', words.unknownItem)
        const local = await checksumItem(entry, record)
        if (local.changed) store.write(record)
        const localVersion = record.versions[entry.item] ?? null
        const offer = incomingFor(entry.item, localVersion).find(
          (candidate) => candidate.connectionId === input.connectionId && candidate.version.checksum === input.checksum,
        )
        if (!offer) {
          const machine = peerList().find((peer) => peer.id === input.connectionId)?.machineName
          return refuse('not_found', machine ? words.notOffered(machine) : words.unknownMachine)
        }
        const read = await readFromPeer(offer, entry.item)
        if (!read.ok) return read
        // The machine moved on since it said: what it has now is the offer.
        if (read.value.version.checksum !== offer.version.checksum) {
          peerViews.get(offer.connectionId)?.set(entry.item, read.value.version)
          void emit()
        }
        const relation = relateVersions(localVersion, read.value.version)
        return {
          ok: true as const,
          value: {
            item: entry.item,
            runtime: entry.runtime,
            fileName: entry.fileName,
            machineName: offer.machineName,
            local: local.text !== null && localVersion ? { text: local.text, version: localVersion } : null,
            incoming: read.value,
            conflict: relation === 'conflict',
          },
        }
      })
    },

    apply: (input) => serial(() => applyNow(input)),
    snapshot,
    checkPeers,

    beforeAgentLaunch() {
      if (!store.read().enabled) return
      void snapshot().catch((error: unknown) => options.log?.(`Agent sync could not read its files: ${message(error)}`))
    },

    onChanged(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    start() {
      if (!stopReached) {
        const reach = peers()
        stopReached =
          reach?.onReached?.((connectionId) => {
            void checkPeers(connectionId)
          }) ?? null
      }
      startTimers()
      if (store.read().enabled) void snapshot().then(() => checkPeers())
    },

    stop() {
      if (timer) clearInterval(timer)
      timer = null
      stopReached?.()
      stopReached = null
    },
  }
}

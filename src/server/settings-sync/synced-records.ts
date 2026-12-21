import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type {
  AgentLaunchSettings,
  AgentLaunchSettingsActor,
  AgentLaunchSettingsPatch,
  AgentLaunchSettingsRecord,
} from '../../../packages/studio-protocol/src/agent-settings'
import type { StudioCapability } from '../../../packages/studio-protocol/src/handshake'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { writeFileAtomic } from '../platform/atomic-file'

// Records in the launch settings that the owner keeps the same on all of
// their desktops, such as the names of their machines and their saved layout
// templates. Each kind of record is kept by id, and for each id this engine
// keeps when it last changed, in a file of its own in the data folder. A
// record that is deleted keeps its time too, as a tombstone, so a delete
// beats an older edit that arrives after it.
//
// A change made here, from a window or from a phone, is seen through the
// launch settings and stamped with the time. It is then offered at once to
// each of the owner's desktops that can be reached (the kind's `offer`
// method). Each time the mesh reaches one of those desktops, this desktop
// also reads that desktop's records (the kind's `list` method), so a change
// made while one of them was away arrives when it is back. For each id, the
// later change wins.
//
// A record that was kept before its kind was synced has no time. It counts as
// older than any change and newer than no record at all, so records made
// before are spread to the desktops that have none with that id, and two
// desktops that kept the same id differently each keep their own until it is
// changed again.

/** How far ahead of this machine's clock a time that another machine sent may be; a later one is not taken. */
export const SYNCED_RECORDS_CLOCK_SKEW_MS = 5 * 60_000

/** The time that a record from before its kind was synced counts as having. */
const BEFORE_SYNC = 1

/** One record as this engine trades it: its id on the wire, the record (null once deleted), and when it changed. */
export type SyncedRecordEntry<T> = { id: string; value: T | null; at: number }

/** A paired machine that this one may ask: the pairing's id, and what it granted this machine there. */
export type SyncedRecordsPeer = { id: string; scopes: readonly string[] }

export type SyncedRecordsPeers = {
  list(): SyncedRecordsPeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: Pick<StudioClient, 'supports' | 'request'>) => Promise<T>): Promise<T>
  /** Hear each machine that the mesh has just found reachable. Returns the unsubscriber. */
  onReached?(listener: (connectionId: string) => void): () => void
}

/** The launch settings, as far as the synced records need them. */
export type SyncedRecordsSettingsStore = {
  get(): AgentLaunchSettings
  update(patch: unknown, actor: AgentLaunchSettingsActor): unknown
  subscribe(listener: (record: AgentLaunchSettingsRecord) => void): () => void
}

/** The client that a peer is asked through. */
export type SyncedRecordsClient = Pick<StudioClient, 'supports' | 'request'>

/**
 * One kind of synced record: where the launch settings keep it, how two are
 * compared and read, which ids are traded, and how the kind is spoken on the
 * wire.
 */
export type SyncedRecordKind<T> = {
  /** What a log line calls the records. */
  logName: string
  /** The start of the command id of an offer. */
  commandPrefix: string
  /** The file in the data folder that keeps the times. */
  file: string
  /** The capability that a peer lists when it trades this kind. */
  capability: StudioCapability
  /** The records in the launch settings, by the id that this machine keeps each under. */
  records(settings: AgentLaunchSettings): Readonly<Record<string, T>>
  /** The launch settings patch that sets each record, or deletes it for null. */
  patch(changes: Record<string, T | null>): AgentLaunchSettingsPatch
  same(left: T | undefined, right: T | undefined): boolean
  /**
   * A record as another desktop sent it, read with care. Null takes it as
   * deleted (a record that reads as its defaults), and undefined leaves it
   * for a later change (a record that this build cannot read).
   */
  read(value: unknown): T | null | undefined
  /** Whether a record with this id, as this machine keeps it, is traded. */
  traded(id: string): boolean
  /**
   * The id on the wire of a record that this machine keeps under `id`, given
   * this machine's own id on the wire (`self`); null when it is not sent.
   * Absent, an id is the same on the wire.
   */
  wireId?(id: string, self: string | null): string | null
  /** The id that this machine keeps a record under, from its id on the wire; null when it is not taken. Absent, the same. */
  localId?(wireId: string, self: string | null): string | null
  /** Ask a peer for its records. */
  list(client: SyncedRecordsClient): Promise<SyncedRecordEntry<T>[]>
  /** Offer a peer the records that changed here. */
  offer(client: SyncedRecordsClient, commandId: string, entries: SyncedRecordEntry<T>[]): Promise<unknown>
}

export type SyncedRecordsOptions = {
  /** BuildDog's data folder: where the times are kept. */
  dataDir: () => string
  settings: SyncedRecordsSettingsStore
  /** This machine's own id on the wire, for a kind that maps ids (`wireId`); null while it is not known. */
  self?: () => Promise<string | null>
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => SyncedRecordsPeers | null
  now?: () => number
  log?: (message: string) => void
}

export type SyncedRecords<T> = {
  /** Every record that is traded, as the wire names it. */
  list(): Promise<SyncedRecordEntry<T>[]>
  /** Take the entries that are later than the ones here; answers how many were taken. */
  take(entries: readonly SyncedRecordEntry<T>[]): Promise<number>
  /** Read the records of the owner's desktops (or one), and take what is later. */
  askPeers(connectionId?: string): Promise<void>
  /** Follow the launch settings and the mesh. */
  start(): void
  stop(): void
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createSyncedRecords<T>(kind: SyncedRecordKind<T>, options: SyncedRecordsOptions): SyncedRecords<T> {
  const now = options.now ?? Date.now
  const file = () => join(options.dataDir(), kind.file)
  const records = (): Readonly<Record<string, T>> => kind.records(options.settings.get())
  const wireIdOf = (id: string, self: string | null) => (kind.wireId ? kind.wireId(id, self) : id)
  const localIdOf = (wireId: string, self: string | null) => (kind.localId ? kind.localId(wireId, self) : wireId)
  const selfId = async () => (options.self ? options.self() : null)
  /** When each record last changed, by the id that this machine keeps it under. */
  const stamps: Record<string, number> = {}
  /** The records as they were last seen, to tell which one a write changed. */
  let seen: Record<string, T> = { ...records() }
  /** Set while this engine writes records that it took, so that the write is not stamped as a change made here. */
  let taking = false
  let stopSettings: (() => void) | null = null
  let stopReached: (() => void) | null = null
  let commandCount = 0

  const loaded: Promise<void> = (async () => {
    try {
      const raw: unknown = JSON.parse(await readFile(file(), 'utf8'))
      const at = raw && typeof raw === 'object' ? (raw as { at?: unknown }).at : null
      if (at && typeof at === 'object' && !Array.isArray(at))
        for (const [id, value] of Object.entries(at as Record<string, unknown>))
          if (kind.traded(id) && typeof value === 'number' && Number.isFinite(value))
            stamps[id] = Math.max(stamps[id] ?? 0, value)
    } catch {
      // No file yet, or one that is not readable: every record counts as being from before sync.
    }
  })()

  let writes: Promise<void> = Promise.resolve()
  function keep(): Promise<void> {
    const snapshot = JSON.stringify({ at: stamps })
    writes = writes
      .then(async () => {
        await mkdir(options.dataDir(), { recursive: true })
        await writeFileAtomic(file(), snapshot)
      })
      .catch((error: unknown) => options.log?.(`Could not keep the times of the ${kind.logName}: ${message(error)}`))
    return writes
  }

  function stampOf(id: string, held: Readonly<Record<string, T>>): number {
    return stamps[id] ?? (held[id] ? BEFORE_SYNC : 0)
  }

  function entriesFor(ids: Iterable<string>, self: string | null): SyncedRecordEntry<T>[] {
    const held = records()
    const entries: SyncedRecordEntry<T>[] = []
    for (const id of ids) {
      if (!kind.traded(id)) continue
      const wireId = wireIdOf(id, self)
      const at = stampOf(id, held)
      if (!wireId || at === 0) continue
      entries.push({ id: wireId, value: held[id] ?? null, at })
    }
    return entries
  }

  function owners(reach: SyncedRecordsPeers): SyncedRecordsPeer[] {
    return reach.list().filter((peer) => tailnetDeviceIsOwners(peer.scopes))
  }

  /** Offer the records that changed here to each of the owner's desktops that answers now. */
  function offer(entries: SyncedRecordEntry<T>[]): void {
    const reach = options.peers?.()
    if (!reach || entries.length === 0) return
    for (const peer of owners(reach)) {
      const commandId = `${kind.commandPrefix}-${now().toString(36)}-${(commandCount += 1)}`
      void reach
        .ask(peer.id, async (client) => {
          if (!client.supports(kind.capability)) return
          await kind.offer(client, commandId, entries)
        })
        // A desktop that is away reads the change itself when it is next reached.
        .catch(() => undefined)
    }
  }

  function onSettings(record: AgentLaunchSettingsRecord): void {
    const held = kind.records(record.settings)
    const before = seen
    seen = { ...held }
    if (taking) return
    const changed = [...new Set([...Object.keys(before), ...Object.keys(held)])].filter(
      (id) => kind.traded(id) && !kind.same(before[id], held[id]),
    )
    if (changed.length === 0) return
    // A change made here is always later than the one it replaced, even when
    // this machine's clock is behind the machine that made that one.
    for (const id of changed) stamps[id] = Math.max(now(), (stamps[id] ?? 0) + 1)
    void keep()
    void selfId().then((self) => offer(entriesFor(changed, self)))
  }

  async function take(entries: readonly SyncedRecordEntry<T>[]): Promise<number> {
    await loaded
    const self = await selfId()
    const held = records()
    const latest = now() + SYNCED_RECORDS_CLOCK_SKEW_MS
    const changes: Record<string, T | null> = {}
    let taken = 0
    for (const entry of entries) {
      const id = localIdOf(entry.id, self)
      if (!id || !kind.traded(id)) continue
      if (entry.at > latest || entry.at <= stampOf(id, held)) continue
      const value = entry.value === null ? null : kind.read(entry.value)
      if (value === undefined) continue
      changes[id] = value
      stamps[id] = entry.at
      taken += 1
    }
    if (taken === 0) return 0
    taking = true
    try {
      options.settings.update(kind.patch(changes), 'system')
    } finally {
      taking = false
    }
    await keep()
    return taken
  }

  async function askOne(reach: SyncedRecordsPeers, connectionId: string): Promise<void> {
    try {
      const entries = await reach.ask(connectionId, async (client) =>
        client.supports(kind.capability) ? kind.list(client) : null,
      )
      if (entries) await take(entries)
    } catch {
      // Away, or from before this kind was synced: it is asked again when it is next reached.
    }
  }

  async function askPeers(connectionId?: string): Promise<void> {
    const reach = options.peers?.()
    if (!reach) return
    const asked = owners(reach).filter((peer) => connectionId === undefined || peer.id === connectionId)
    await Promise.all(asked.map((peer) => askOne(reach, peer.id)))
  }

  return {
    async list() {
      await loaded
      return entriesFor(new Set([...Object.keys(records()), ...Object.keys(stamps)]), await selfId())
    },
    take,
    askPeers,
    start() {
      if (stopSettings) return
      seen = { ...records() }
      stopSettings = options.settings.subscribe(onSettings)
      stopReached = options.peers?.()?.onReached?.((connectionId) => void askPeers(connectionId)) ?? null
      void loaded.then(() => askPeers())
    },
    stop() {
      stopSettings?.()
      stopSettings = null
      stopReached?.()
      stopReached = null
    },
  }
}

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type {
  AgentLaunchSettings,
  AgentLaunchSettingsActor,
  AgentLaunchSettingsRecord,
  MachineMarkSetting,
  MachineMarkSettings,
  MachineMarkSyncEntry,
} from '../../../packages/studio-protocol/src/agent-settings'
import { STUDIO_MACHINE_MARKS_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import { LOCAL_MACHINE_MARK_ID, normalizeMachineMarkSetting, shortHostName } from '../../shared/machine-identity'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { writeFileAtomic } from '../platform/atomic-file'

// The names, kinds and colours that the owner gave their machines, kept the
// same on all of the owner's desktops (owner ruling 2026-12-14, which
// replaced the earlier rule that a name was each device's own).
//
// The marks themselves stay where they always were, in the launch settings
// (`machineMarks`). Beside them, this file keeps when each machine's mark last
// changed. A change made here, from a window or from a phone, is seen through
// the launch settings and stamped with the time. It is then offered at once to
// each of the owner's desktops that can be reached (`machineMarks.offer`).
// Each time the mesh reaches one of those desktops, this desktop also reads
// that desktop's marks (`machineMarks.list`), so a change made while one of
// them was away arrives when it is back. For each machine, the later change
// wins.
//
// This machine keeps its own mark under `local`. On the wire it goes by its
// short name on the tailnet (`tailnet:<name>`), which is the name that the
// other desktops paired with it under and key it by, and an entry with that id
// is read here as `local`. The OS host name is not used: two Macs can share
// one (a Mac set up from another copies it), and the tailnet tells them apart.
// Until the tailnet says this machine's name, its own mark is not traded and
// no entry is read as its own. Only paired machines and
// SSH machines are traded: a WSL distribution's id (`wsl:Ubuntu`) names a
// different machine on each Windows desktop.
//
// A mark that was set before this sync existed has no time. It counts as
// older than any change and newer than no mark at all, so the names that a
// person gave before are spread to the desktops that have none for that
// machine, and two desktops that named a machine differently each keep their
// own until it is renamed again.

/** The file in the data folder. */
export const MACHINE_MARK_SYNC_FILE = 'machine-mark-sync.json'

/** How far ahead of this machine's clock a time that another machine sent may be; a later one is not taken. */
export const MACHINE_MARK_SYNC_CLOCK_SKEW_MS = 5 * 60_000

/** The time that a mark from before this sync counts as having. */
const BEFORE_SYNC = 1

/** A paired machine that this one may ask: the pairing's id, and what it granted this machine there. */
export type MachineMarkSyncPeer = { id: string; scopes: readonly string[] }

export type MachineMarkSyncPeers = {
  list(): MachineMarkSyncPeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: Pick<StudioClient, 'supports' | 'request'>) => Promise<T>): Promise<T>
  /** Hear each machine that the mesh has just found reachable. Returns the unsubscriber. */
  onReached?(listener: (connectionId: string) => void): () => void
}

/** The launch settings, as far as the marks need them. */
export type MachineMarkSettingsStore = {
  get(): AgentLaunchSettings
  update(patch: unknown, actor: AgentLaunchSettingsActor): unknown
  subscribe(listener: (record: AgentLaunchSettingsRecord) => void): () => void
}

export type MachineMarkSyncOptions = {
  /** BuildDog's data folder: where the times are kept. */
  dataDir: () => string
  settings: MachineMarkSettingsStore
  /** This machine's name on the tailnet (its MagicDNS name), or null while it cannot be read. */
  selfName: () => Promise<string | null>
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => MachineMarkSyncPeers | null
  now?: () => number
  log?: (message: string) => void
}

export type MachineMarkSync = {
  /** Every mark that is traded, as the wire names it. */
  list(): Promise<MachineMarkSyncEntry[]>
  /** Take the entries that are later than the ones here; answers how many were taken. */
  take(entries: readonly MachineMarkSyncEntry[]): Promise<number>
  /** Read the marks of the owner's desktops (or one), and take what is later. */
  askPeers(connectionId?: string): Promise<void>
  /** Follow the launch settings and the mesh. */
  start(): void
  stop(): void
}

/** Whether a mark with this id is traded: a paired machine, an SSH machine, or this machine itself. */
function traded(id: string): boolean {
  return id === LOCAL_MACHINE_MARK_ID || id.startsWith('tailnet:') || id.startsWith('ssh:')
}

function sameMark(left: MachineMarkSetting | undefined, right: MachineMarkSetting | undefined): boolean {
  return left?.kind === right?.kind && left?.colour === right?.colour && left?.name === right?.name
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createMachineMarkSync(options: MachineMarkSyncOptions): MachineMarkSync {
  const now = options.now ?? Date.now
  const file = () => join(options.dataDir(), MACHINE_MARK_SYNC_FILE)
  /** When each mark last changed, by the id that this machine keeps it under. */
  let stamps: Record<string, number> = {}
  /** The marks as they were last seen, to tell which one a write changed. */
  let seen: MachineMarkSettings = { ...options.settings.get().machineMarks }
  /** Set while this service writes marks that it took, so that the write is not stamped as a change made here. */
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
          if (traded(id) && typeof value === 'number' && Number.isFinite(value))
            stamps[id] = Math.max(stamps[id] ?? 0, value)
    } catch {
      // No file yet, or one that is not readable: every mark counts as being from before sync.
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
      .catch((error: unknown) => options.log?.(`Could not keep the times of the machine marks: ${message(error)}`))
    return writes
  }

  /** This machine's id on the wire, once the tailnet has said its name; read again until it has. */
  let self: string | null = null
  async function selfId(): Promise<string | null> {
    if (self) return self
    const name = shortHostName((await options.selfName().catch(() => null)) ?? '')
    if (name) self = `tailnet:${name}`
    return self
  }

  function stampOf(id: string, marks: MachineMarkSettings): number {
    return stamps[id] ?? (marks[id] ? BEFORE_SYNC : 0)
  }

  function entriesFor(ids: Iterable<string>, self: string | null): MachineMarkSyncEntry[] {
    const marks = options.settings.get().machineMarks
    const entries: MachineMarkSyncEntry[] = []
    for (const id of ids) {
      if (!traded(id)) continue
      // A mark kept for this machine under its own wire id would say it twice.
      if (id === self) continue
      const wireId = id === LOCAL_MACHINE_MARK_ID ? self : id
      const at = stampOf(id, marks)
      if (!wireId || at === 0) continue
      entries.push({ id: wireId, mark: marks[id] ?? null, at })
    }
    return entries
  }

  function owners(reach: MachineMarkSyncPeers): MachineMarkSyncPeer[] {
    return reach.list().filter((peer) => tailnetDeviceIsOwners(peer.scopes))
  }

  /** Offer the marks that changed here to each of the owner's desktops that answers now. */
  function offer(entries: MachineMarkSyncEntry[]): void {
    const reach = options.peers?.()
    if (!reach || entries.length === 0) return
    for (const peer of owners(reach)) {
      const commandId = `marks-${now().toString(36)}-${(commandCount += 1)}`
      void reach
        .ask(peer.id, async (client) => {
          if (!client.supports(STUDIO_MACHINE_MARKS_SYNC_CAPABILITY)) return
          await client.request('machineMarks.offer', { commandId, entries })
        })
        // A desktop that is away reads the change itself when it is next reached.
        .catch(() => undefined)
    }
  }

  function onSettings(record: AgentLaunchSettingsRecord): void {
    const marks = record.settings.machineMarks
    const before = seen
    seen = { ...marks }
    if (taking) return
    const changed = [...new Set([...Object.keys(before), ...Object.keys(marks)])].filter(
      (id) => traded(id) && !sameMark(before[id], marks[id]),
    )
    if (changed.length === 0) return
    // A change made here is always later than the one it replaced, even when
    // this machine's clock is behind the machine that made that one.
    for (const id of changed) stamps[id] = Math.max(now(), (stamps[id] ?? 0) + 1)
    void keep()
    void selfId().then((self) => offer(entriesFor(changed, self)))
  }

  async function take(entries: readonly MachineMarkSyncEntry[]): Promise<number> {
    await loaded
    const self = await selfId()
    const marks = options.settings.get().machineMarks
    const latest = now() + MACHINE_MARK_SYNC_CLOCK_SKEW_MS
    const patch: Record<string, MachineMarkSetting | null> = {}
    let taken = 0
    for (const entry of entries) {
      const id = entry.id === self ? LOCAL_MACHINE_MARK_ID : entry.id
      // `local` on the wire would mean the sender, whom this machine keys by another id.
      if (entry.id === LOCAL_MACHINE_MARK_ID || !traded(id)) continue
      if (entry.at > latest || entry.at <= stampOf(id, marks)) continue
      patch[id] = entry.mark === null ? null : normalizeMachineMarkSetting(entry.mark)
      stamps[id] = entry.at
      taken += 1
    }
    if (taken === 0) return 0
    taking = true
    try {
      options.settings.update({ machineMarks: patch }, 'system')
    } finally {
      taking = false
    }
    await keep()
    return taken
  }

  async function askOne(reach: MachineMarkSyncPeers, connectionId: string): Promise<void> {
    try {
      const entries = await reach.ask(connectionId, async (client) => {
        if (!client.supports(STUDIO_MACHINE_MARKS_SYNC_CAPABILITY)) return null
        return (await client.request('machineMarks.list', {})).entries
      })
      if (entries) await take(entries)
    } catch {
      // Away, or from before this sync: it is asked again when it is next reached.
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
      const marks = options.settings.get().machineMarks
      return entriesFor(new Set([...Object.keys(marks), ...Object.keys(stamps)]), await selfId())
    },
    take,
    askPeers,
    start() {
      if (stopSettings) return
      seen = { ...options.settings.get().machineMarks }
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

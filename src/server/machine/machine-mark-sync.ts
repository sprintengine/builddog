import type { MachineMarkSetting, MachineMarkSyncEntry } from '../../../packages/studio-protocol/src/agent-settings'
import { STUDIO_MACHINE_MARKS_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import { LOCAL_MACHINE_MARK_ID, normalizeMachineMarkSetting, shortHostName } from '../../shared/machine-identity'
import {
  createSyncedRecords,
  type SyncedRecordKind,
  type SyncedRecordsPeers,
  type SyncedRecordsSettingsStore,
} from '../settings-sync/synced-records'

// The names, kinds and colours that the owner gave their machines, kept the
// same on all of the owner's desktops (owner ruling 2026-12-14, which
// replaced the earlier rule that a name was each device's own).
//
// The marks themselves stay where they always were, in the launch settings
// (`machineMarks`). They are the first kind of synced record
// (`settings-sync/synced-records.ts`), which keeps when each machine's mark
// last changed. A change made here, from a window or from a phone, is seen through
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

export type MachineMarkSyncPeers = SyncedRecordsPeers

/** The launch settings, as far as the marks need them. */
export type MachineMarkSettingsStore = SyncedRecordsSettingsStore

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

const MACHINE_MARKS: SyncedRecordKind<MachineMarkSetting> = {
  // not-copy: only the diagnostic log names the records, as it did before the engine.
  logName: 'machine marks',
  commandPrefix: 'marks',
  file: MACHINE_MARK_SYNC_FILE,
  capability: STUDIO_MACHINE_MARKS_SYNC_CAPABILITY,
  records: (settings) => settings.machineMarks,
  patch: (changes) => ({ machineMarks: changes }),
  same: sameMark,
  // A mark that reads as nothing is one returned to its defaults.
  read: normalizeMachineMarkSetting,
  traded,
  wireId(id, self) {
    // A mark kept for this machine under its own wire id would say it twice.
    if (id === self) return null
    return id === LOCAL_MACHINE_MARK_ID ? self : id
  },
  localId(wireId, self) {
    // `local` on the wire would mean the sender, whom this machine keys by another id.
    if (wireId === LOCAL_MACHINE_MARK_ID) return null
    return wireId === self ? LOCAL_MACHINE_MARK_ID : wireId
  },
  list: async (client) =>
    (await client.request('machineMarks.list', {})).entries.map(({ id, mark, at }) => ({ id, value: mark, at })),
  offer: (client, commandId, entries) =>
    client.request('machineMarks.offer', {
      commandId,
      entries: entries.map(({ id, value, at }) => ({ id, mark: value, at })),
    }),
}

export function createMachineMarkSync(options: MachineMarkSyncOptions): MachineMarkSync {
  /** This machine's id on the wire, once the tailnet has said its name; read again until it has. */
  let self: string | null = null
  const records = createSyncedRecords(MACHINE_MARKS, {
    dataDir: options.dataDir,
    settings: options.settings,
    async self() {
      if (self) return self
      const name = shortHostName((await options.selfName().catch(() => null)) ?? '')
      if (name) self = `tailnet:${name}`
      return self
    },
    ...(options.peers ? { peers: options.peers } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.log ? { log: options.log } : {}),
  })
  return {
    list: async () => (await records.list()).map(({ id, value, at }) => ({ id, mark: value, at })),
    take: (entries) => records.take(entries.map(({ id, mark, at }) => ({ id, value: mark, at }))),
    askPeers: records.askPeers,
    start: records.start,
    stop: records.stop,
  }
}

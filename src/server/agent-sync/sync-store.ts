import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readAgentSyncVersion, type AgentSyncVersion } from '../../../packages/studio-protocol/src/agent-sync'
import { writeFileAtomicSync } from '../platform/atomic-file'

// What sync keeps on this machine, in BuildDog's data folder: whether it is
// on, the version of each item this machine last knew, and the items whose
// last take stopped part way. Nothing else: no
// older contents, and nothing about other machines, which are asked again
// each time they are reached. A record written by an earlier build may also
// hold whether updates were taken without asking and a file for each runtime;
// both are dropped when it is read, since updates are always taken now and
// sync writes only BuildDog's own folders.

/** The file in the data folder. */
export const AGENT_SYNC_STATE_FILE = 'agent-sync.json'

export type AgentSyncRecord = {
  enabled: boolean
  /** The version of each item this machine last knew. */
  versions: Record<string, AgentSyncVersion>
  /**
   * The items whose last take stopped part way. Until a take of one succeeds,
   * what is on disk is not this machine's own edit, so no version is made
   * from it.
   */
  pending: string[]
}

const empty = (): AgentSyncRecord => ({ enabled: false, versions: {}, pending: [] })

export type AgentSyncStore = {
  read(): AgentSyncRecord
  write(record: AgentSyncRecord): void
}

/** The record in `dataDir()`, read once and written whole on each change. A missing or unreadable file reads as sync off. */
export function createAgentSyncStore(dataDir: () => string, log?: (message: string) => void): AgentSyncStore {
  let held: AgentSyncRecord | null = null
  const file = () => join(dataDir(), AGENT_SYNC_STATE_FILE)
  return {
    read() {
      if (held) return held
      held = parseRecord(readText(file(), log))
      return held
    },
    write(record) {
      held = record
      mkdirSync(dataDir(), { recursive: true })
      writeFileAtomicSync(file(), `${JSON.stringify({ version: 1, ...record }, null, 2)}\n`)
    },
  }
}

function readText(path: string, log?: (message: string) => void): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.(`Could not read ${path}: ${String(error)}`)
    return null
  }
}

/** A record as written by any build: what it does not understand is dropped. */
function parseRecord(text: string | null): AgentSyncRecord {
  if (!text) return empty()
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return empty()
  }
  if (typeof value !== 'object' || value === null) return empty()
  const record = value as Record<string, unknown>
  const versions: Record<string, AgentSyncVersion> = {}
  if (typeof record.versions === 'object' && record.versions !== null)
    for (const [item, version] of Object.entries(record.versions)) {
      const read = readAgentSyncVersion(version)
      if (read) versions[item] = read
    }
  const pending = Array.isArray(record.pending)
    ? record.pending.filter((item): item is string => typeof item === 'string')
    : []
  return { enabled: record.enabled === true, versions, pending }
}

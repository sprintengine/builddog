import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readAgentSyncVersion, type AgentSyncVersion } from '../../../packages/studio-protocol/src/agent-sync'
import { writeFileAtomicSync } from '../platform/atomic-file'

// What sync keeps on this machine, in BuildDog's data folder: whether it is
// on, whether updates are taken without asking, the files a person pointed
// runtimes at, and the version of each item this machine last knew. Nothing
// else: no older text, and nothing about other machines, which are asked
// again each time they are reached.

/** The file in the data folder. */
export const AGENT_SYNC_STATE_FILE = 'agent-sync.json'

export type AgentSyncRecord = {
  enabled: boolean
  autoApply: boolean
  /** A runtime's file, where the person chose one. */
  paths: Record<string, string>
  /** The version of each item this machine last knew. */
  versions: Record<string, AgentSyncVersion>
}

const EMPTY: AgentSyncRecord = { enabled: false, autoApply: false, paths: {}, versions: {} }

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
  if (!text) return { ...EMPTY }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ...EMPTY }
  }
  if (typeof value !== 'object' || value === null) return { ...EMPTY }
  const record = value as Record<string, unknown>
  const paths: Record<string, string> = {}
  if (typeof record.paths === 'object' && record.paths !== null)
    for (const [runtime, path] of Object.entries(record.paths))
      if (typeof path === 'string' && path.trim()) paths[runtime] = path
  const versions: Record<string, AgentSyncVersion> = {}
  if (typeof record.versions === 'object' && record.versions !== null)
    for (const [item, version] of Object.entries(record.versions)) {
      const read = readAgentSyncVersion(version)
      if (read) versions[item] = read
    }
  return { enabled: record.enabled === true, autoApply: record.autoApply === true, paths, versions }
}

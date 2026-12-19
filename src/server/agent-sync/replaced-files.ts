import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { AgentSyncSetupFile } from '../../../packages/studio-protocol/src/agent-sync'
import { onDisk, type SyncRuntime } from './runtime-setups'
import { rewriteHome, type SetupFile } from './setup-files'

// What this machine had when another machine's setup won over an edit of its
// own. Of two setups that were changed apart, sync takes one whole, and the
// other machine's edit would be gone with no way back. So the files that such
// a take changes or removes are copied into BuildDog's data folder first, in a
// folder for each take. They can hold the keys of MCP servers, so only the
// person's own account can read them. A plain update, one that descends from
// what is here, replaces nothing that the sender did not already have, and is
// not kept.

/** The folder in the data folder: `<runtime's folder>/<time>/<path in the setup>`. */
export const AGENT_SYNC_REPLACED_FOLDER = 'agent-sync-replaced'

/** How many takes are kept for each runtime; the oldest go first. */
const KEPT_TAKES = 10

/** Copy the files that a take is about to change or remove. Answers the folder that holds them, or null when there are none. */
export async function keepReplacedFiles(input: {
  dataDir: string
  entry: SyncRuntime
  local: readonly SetupFile[]
  arrived: readonly AgentSyncSetupFile[]
  /** The home folders of the machine that sent the setup and of this one: a take swaps one for the other as it writes. */
  homes: { from: string; to: string }
  at: number
}): Promise<string | null> {
  const { from, to } = input.homes
  const arrived = new Map(
    input.arrived.map((file) => [file.path, rewriteHome(Buffer.from(file.data, 'base64'), from, to)]),
  )
  const replaced = input.local.filter((file) => !arrived.get(file.path)?.equals(file.bytes))
  if (replaced.length === 0) return null
  const kept = join(input.dataDir, AGENT_SYNC_REPLACED_FOLDER, input.entry.folder)
  // A time that sorts by name, without the colons that Windows refuses.
  const folder = join(kept, new Date(input.at).toISOString().replace(/[:.]/gu, '-'))
  for (const file of replaced) {
    const path = onDisk(folder, file.path, process.platform)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, file.bytes, { mode: 0o600 })
  }
  const takes = (await readdir(kept)).sort()
  for (const old of takes.slice(0, -KEPT_TAKES)) await rm(join(kept, old), { recursive: true, force: true })
  return folder
}

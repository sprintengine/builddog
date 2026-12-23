import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { HomeMachineContent } from '../../../packages/studio-protocol/src/public'
import { onDisk } from '../agent-sync/runtime-setups'
import { setupFileOf } from './items'

// What this desktop had when the home machine's copy won over a change of its
// own, and what a sync deleted here, on the home machine too. It is kept in
// BuildDog's data folder, in one folder for each sync that wrote over or
// deleted something: each setup file under its runtime's folder, and the
// settings together in one file. A folder that holds only deletes says so in
// its name and is counted apart, so that everyday deletes never push out an
// edit that was replaced. A setup can hold the keys of MCP servers, so only the
// person's own account can read them.

/** The folder in the data folder: `<time>/<runtime's folder>/<path in the setup>`. */
export const HOME_MACHINE_REPLACED_FOLDER = 'home-machine-replaced'
/** The file in a sync's folder that holds the settings, by the id of each item. */
const SETTINGS_FILE = 'settings.json'

/** The end of the name of a sync's folder that holds only deletes. */
const DELETED = '-deleted'

/** How many syncs of each kind are kept; the oldest go first. */
const KEPT_SYNCS = 10

export type ReplacedItems = {
  /** The folder that this sync's copies are in, until it is finished as one that only deleted. */
  folder: string
  /** Copy what is about to be written over. Rejects when it cannot, and then nothing may be written over. */
  keep(items: ReadonlyMap<string, HomeMachineContent>): Promise<void>
  /**
   * The sync is over: the oldest copies go, and so does this one when nothing
   * was lost after all. A sync that both replaced and deleted counts as `replaced`.
   */
  finish(lost: 'replaced' | 'deleted' | 'nothing'): Promise<void>
}

export function createReplacedItems(dataDir: string, at: number): ReplacedItems {
  const all = join(dataDir, HOME_MACHINE_REPLACED_FOLDER)
  // A time that sorts by name, without the colons that Windows refuses.
  const folder = join(all, new Date(at).toISOString().replace(/[:.]/gu, '-'))
  const settings: Record<string, unknown> = {}
  const write = async (path: string, bytes: Buffer | string): Promise<void> => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, bytes, { mode: 0o600 })
  }
  return {
    folder,
    async keep(items) {
      for (const [id, content] of items) {
        const file = setupFileOf(id)
        if (file && 'data' in content)
          await write(
            onDisk(join(folder, file.entry.folder), file.path, process.platform),
            Buffer.from(content.data, 'base64'),
          )
        else if ('value' in content) settings[id] = content.value
      }
      if (Object.keys(settings).length > 0)
        await write(join(folder, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`)
    },
    async finish(lost) {
      if (lost === 'nothing') await rm(folder, { recursive: true, force: true })
      else if (lost === 'deleted') await rename(folder, `${folder}${DELETED}`)
      const kept = (await readdir(all).catch(() => [])).sort()
      for (const deletes of [true, false]) {
        const ofKind = kept.filter((name) => name.endsWith(DELETED) === deletes)
        for (const old of ofKind.slice(0, -KEPT_SYNCS)) await rm(join(all, old), { recursive: true, force: true })
      }
    },
  }
}

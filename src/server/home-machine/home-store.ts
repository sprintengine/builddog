import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  isHomeMachineItemId,
  readHomeMachineChoice,
  type HomeMachineChoice,
} from '../../../packages/studio-protocol/src/public'
import { writeFileAtomicSync } from '../platform/atomic-file'
import type { Base, Checksum } from './compare'

// What a desktop keeps about the home machine, in BuildDog's data folder:
// which machine it is, whether this desktop takes part, and for each item the
// two checksums that it and the home machine last agreed on. The home machine
// itself keeps no bases, because its state is what is on it.

/** The file in the data folder. */
export const HOME_MACHINE_FILE = 'home-machine.json'

export type HomeMachineRecord = {
  choice: HomeMachineChoice | null
  /** False keeps this desktop's own settings. */
  takesPart: boolean
  bases: Map<string, Base>
  /** When this desktop last finished a sync, ms epoch. */
  lastSyncedAt: number | null
}

export type HomeMachineStore = {
  read(): HomeMachineRecord
  write(patch: Partial<HomeMachineRecord>): void
}

const empty = (): HomeMachineRecord => ({ choice: null, takesPart: true, bases: new Map(), lastSyncedAt: null })

/** The record in `dataDir()`, read once and written whole on each change. A file that cannot be read has no home machine in it. */
export function createHomeMachineStore(dataDir: () => string, log?: (message: string) => void): HomeMachineStore {
  let held: HomeMachineRecord | null = null
  const file = () => join(dataDir(), HOME_MACHINE_FILE)
  const read = (): HomeMachineRecord => {
    if (held) return held
    try {
      held = parse(JSON.parse(readFileSync(file(), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.(`Could not read ${file()}: ${String(error)}`)
      held = empty()
    }
    return held
  }
  return {
    read,
    write(patch) {
      held = { ...read(), ...patch }
      const { choice, takesPart, lastSyncedAt } = held
      // An item that both read the same way, as nearly all are, is written as its one checksum.
      const bases = Object.fromEntries(
        [...held.bases].map(([id, base]) => [id, base.own === base.home ? base.own : base]),
      )
      mkdirSync(dataDir(), { recursive: true })
      writeFileAtomicSync(
        file(),
        `${JSON.stringify({ version: 1, choice, takesPart, lastSyncedAt, bases }, null, 2)}\n`,
      )
    },
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isChecksum = (value: unknown): value is Checksum => value === null || typeof value === 'string'

function parse(value: unknown): HomeMachineRecord {
  if (!isRecord(value)) return empty()
  const bases = new Map<string, Base>()
  if (isRecord(value.bases))
    for (const [id, base] of Object.entries(value.bases)) {
      if (!isHomeMachineItemId(id)) continue
      if (typeof base === 'string') bases.set(id, { own: base, home: base })
      else if (isRecord(base) && isChecksum(base.own) && isChecksum(base.home))
        bases.set(id, { own: base.own, home: base.home })
    }
  return {
    choice: readHomeMachineChoice(value.choice),
    takesPart: value.takesPart !== false,
    bases,
    lastSyncedAt: typeof value.lastSyncedAt === 'number' ? value.lastSyncedAt : null,
  }
}

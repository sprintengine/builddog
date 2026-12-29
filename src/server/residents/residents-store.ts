import { copyFile, mkdir, readFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'

import {
  isStudioSecretName,
  parseResidentLook,
  type Resident,
  type ResidentLook,
  type ResidentRoutine,
} from '../../../packages/studio-protocol/src/public'
import { isRecord } from '../../shared/records'
import { RESIDENT_FIRST_LOOK } from '../../shared/residents'
import { writeFileAtomic } from '../platform/atomic-file'
import type { KeptChatLeave } from './chat-tools'
import type { KeptResidentKey } from './key-tools'
import type { KeptRoutine } from './routine-book'
import { errorMessage } from '../../shared/errors'

// The desktop's record of the person's long-lived agents: `residents.json` in
// the server's data directory (docs/design/long-lived-agents.md). The desktop
// keeps it, and not the server in their container, because the container
// sleeps, and a sleeping agent is still listed and its routines still fire.
//
// Each record is read by itself, so one that is damaged is dropped alone. The
// file as it was found is then kept beside the new one, for a person to look at.

export type KeptResident = {
  id: string
  name: string
  look: ResidentLook
  painting: string
  createdAt: number
  /** What it looks after. Kept after its chat was made, because a deleted computer means a new chat. */
  job: string | null
  chat: Resident['chat']
  lastLine: string | null
  lastAt: number | null
  /** When a person last looked at its chat. */
  seenAt: number
  /** The keys for web APIs that it asked for or holds, each value sealed (key-tools.ts). */
  keys: KeptResidentKey[]
  /** The chats with full access that it asked to write to, and what the person said (chat-tools.ts). */
  chats: KeptChatLeave[]
}

export type ResidentsRecord = {
  residents: KeptResident[]
  /** `nextAt` is when it is due. It moves on only once a run has ended, so a run that a quit cut short is still due. */
  routines: ResidentRoutine[]
  /** The deleted agents whose chat and folder the container still has. */
  forget: string[]
  /** The environment id of the server in their container, once it has said it. */
  environmentId: string | null
}

export type ResidentsStore = {
  readonly record: ResidentsRecord
  /** Write the record as it stands. Writes go one after another. */
  save(): void
  /** Once every write so far is done. */
  settled(): Promise<void>
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function readChat(value: unknown): Resident['chat'] {
  if (!isRecord(value)) return null
  const environmentId = text(value.environmentId)
  const workspaceId = text(value.workspaceId)
  const agentId = text(value.agentId)
  return environmentId && workspaceId && agentId ? { environmentId, workspaceId, agentId } : null
}

function readKey(value: unknown): KeptResidentKey | null {
  if (!isRecord(value) || !isStudioSecretName(value.name)) return null
  const title = text(value.title)
  const sites = list(value.sites).flatMap((entry) => text(entry) ?? [])
  const url = text(value.url)
  const sealed = text(value.sealed)
  if (!title || sites.length === 0 || (value.state === 'saved' && !sealed)) return null
  return {
    name: value.name,
    title,
    reason: text(value.reason) ?? '',
    ...(url ? { url } : {}),
    sites,
    ...(value.state === 'saved' && sealed ? { state: 'saved', sealed } : { state: 'waiting' }),
  }
}

function readChatLeave(value: unknown): KeptChatLeave | null {
  if (!isRecord(value)) return null
  const chat = text(value.chat)
  const { state } = value
  if (!chat || (state !== 'waiting' && state !== 'allowed' && state !== 'refused')) return null
  return {
    chat,
    title: text(value.title),
    machine: text(value.machine),
    ...(value.ownSettings === true ? { ownSettings: true } : {}),
    state,
    at: time(value.at) ?? 0,
  }
}

function readResident(value: unknown): KeptResident | null {
  if (!isRecord(value)) return null
  const id = text(value.id)
  const name = text(value.name)
  if (!id || !name) return null
  return {
    id,
    name,
    // A face that cannot be read is not a reason to lose the agent.
    look: parseResidentLook(value.look) ?? RESIDENT_FIRST_LOOK,
    painting: text(value.painting) ?? '',
    createdAt: time(value.createdAt) ?? 0,
    job: text(value.job),
    chat: readChat(value.chat),
    lastLine: text(value.lastLine),
    lastAt: time(value.lastAt),
    seenAt: time(value.seenAt) ?? 0,
    keys: list(value.keys).flatMap((entry) => readKey(entry) ?? []),
    chats: list(value.chats).flatMap((entry) => readChatLeave(entry) ?? []),
  }
}

function readRoutine(value: unknown): ResidentRoutine | null {
  const residentId = isRecord(value) ? text(value.residentId) : null
  const routine = readKeptRoutine(value)
  return routine && residentId ? { ...routine, residentId } : null
}

/** A routine as a file holds it, without whose it is. A project's file holds its own (projects/projects-store.ts). */
export function readKeptRoutine(value: unknown): KeptRoutine | null {
  if (!isRecord(value) || !isRecord(value.schedule)) return null
  const id = text(value.id)
  const title = text(value.title)
  const prompt = text(value.prompt)
  const cron = text(value.schedule.cron)
  const timezone = text(value.schedule.timezone)
  if (!id || !title || !prompt || !cron || !timezone) return null
  const last = isRecord(value.lastRun) ? value.lastRun : null
  const at = time(last?.at)
  const message = text(last?.message)
  return {
    id,
    title,
    prompt,
    schedule: { cron, timezone },
    pausedAt: time(value.pausedAt),
    nextAt: time(value.nextAt),
    lastRun: last && at !== null ? { at, ok: last.ok === true, ...(message ? { message } : {}) } : null,
  }
}

export async function openResidentsStore(path: string, log: (message: string) => void): Promise<ResidentsStore> {
  const record: ResidentsRecord = { residents: [], routines: [], forget: [], environmentId: null }
  const damaged = `${path}.damaged`
  try {
    const stored: unknown = JSON.parse(await readFile(path, 'utf8'))
    // not-copy: this is caught just below and goes only to the log.
    if (!isRecord(stored)) throw new Error('it is not a record')
    record.residents = list(stored.residents).flatMap((entry) => readResident(entry) ?? [])
    const known = new Set(record.residents.map((resident) => resident.id))
    const routines = list(stored.routines).flatMap((entry) => readRoutine(entry) ?? [])
    record.routines = routines.filter((routine) => known.has(routine.residentId))
    record.forget = list(stored.forget).flatMap((entry) => text(entry) ?? [])
    record.environmentId = text(stored.environmentId)
    if (
      !Array.isArray(stored.residents) ||
      !Array.isArray(stored.routines) ||
      record.residents.length < stored.residents.length ||
      record.routines.length < stored.routines.length
    ) {
      await copyFile(path, damaged)
      log(`Some of the long-lived agents' records could not be read. The file as it was is kept as ${damaged}.`)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log(`The long-lived agents' records could not be read, and are kept as ${damaged}: ${errorMessage(error)}`)
      try {
        await rename(path, damaged)
      } catch (moving) {
        log(`The damaged file could not be moved: ${errorMessage(moving)}`)
      }
    }
  }
  let writing: Promise<void> = Promise.resolve()
  return {
    record,
    save() {
      writing = writing
        .then(async () => {
          await mkdir(dirname(path), { recursive: true })
          await writeFileAtomic(path, JSON.stringify({ v: 1, ...record }), { mode: 0o600 })
        })
        .catch((error: unknown) => log(`The long-lived agents' records could not be written: ${errorMessage(error)}`))
    },
    settled: () => writing,
  }
}

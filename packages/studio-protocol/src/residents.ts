import { COMMAND_ID, type Commanded, commandedBy, record } from './checks.js'
import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { parseChatAddress } from './environment.js'
import { STUDIO_RESIDENTS_CAPABILITY } from './handshake.js'
import { isStudioSecretName, STUDIO_SECRET_LIMITS } from './agent-secrets.js'

// The person's long-lived agents (docs/design/long-lived-agents.md). People see
// the word "Agents"; in code one of them is a resident, because `agent` already
// names every agent that a chat runs.
//
// The desktop's server keeps who they are and what wakes them. Their chats, and
// the computer that they share, are on the server in their container
// (`resident-computer.ts`), which a client reaches as it reaches any chat there.

/** The parts that a resident's face is built from, each by its id in `dog-parts.json`. */
export type ResidentLook = { colour: string; ears: string; head: string; eyes: string; snout: string }

export type ResidentState = 'asleep' | 'idle' | 'working' | 'needs-you' | 'failed'

/**
 * A key for a web API that the person gives a resident. The desktop keeps the
 * value, and no answer of this protocol ever has it.
 */
export type ResidentKey = {
  /** The resident's own name for it. */
  name: string
  title: string
  reason: string
  /** The https page where the person can make or find it. */
  url?: string
  /** The https origins that the desktop sends it to, and no others. */
  sites: string[]
  state: 'waiting' | 'saved'
}

/** A chat that has full access, or may have it, that a resident wants to write to, or that the person lets it write to. */
export type ResidentChatLeave = {
  /** The chat's address, `<environmentId>:<chatId>`. */
  chat: string
  /** The chat's name and its machine's, as the desktop knows them and never as the resident says them. */
  title: string | null
  machine: string | null
  /** The chat runs on its agent's own settings, which may give it full access; absent for one that has it. */
  ownSettings?: true
  state: 'waiting' | 'allowed'
}

export type Resident = {
  id: string
  name: string
  look: ResidentLook
  /** The painting behind its chat, by id. */
  painting: string
  createdAt: number
  state: ResidentState
  /** The reason it gave, while it needs the person. */
  needs: string | null
  /** The start of its last message, for the list. */
  lastLine: string | null
  lastAt: number | null
  unread: boolean
  /** Where its chat is; null until the chat was first made. */
  chat: { environmentId: string; workspaceId: string; agentId: string } | null
  /** The keys that it asked for or holds. Absent from a desktop that has no protected place to keep one. */
  keys?: ResidentKey[]
  /** The chats with full access that it asked to write to, or may. Absent from a desktop that offers it no other chats. */
  chats?: ResidentChatLeave[]
}

export type ResidentSchedule = {
  /** Five-field cron, as a scheduled agent's (`ScheduledAgentSchedule`). */
  cron: string
  /** The IANA zone that the cron is read in. */
  timezone: string
}

export type ResidentRoutine = {
  id: string
  residentId: string
  title: string
  prompt: string
  schedule: ResidentSchedule
  pausedAt: number | null
  nextAt: number | null
  lastRun: { at: number; ok: boolean; message?: string } | null
}

/** The container that every resident shares. */
export type ResidentComputer = {
  state: 'none' | 'making' | 'stopped' | 'starting' | 'running' | 'failed'
  /** The steps taken so far, in words, while it is made or started. */
  steps: string[]
  problem: string | null
}

/**
 * Whether their computer can be made or started on this desktop, asked before
 * a person makes an agent. `canFix` is false where nothing they do there helps.
 */
export type ResidentComputerCheck = { problem: { words: string; canFix: boolean } | null }

export type ResidentsSnapshot = {
  /** `off` while the person has not turned them on; `policy` where the organisation does not allow them. */
  availability: 'on' | 'off' | 'policy'
  residents: Resident[]
  routines: ResidentRoutine[]
  computer: ResidentComputer
  /**
   * Whether they may work with the person's other chats: the person's switch
   * and the policy. Absent from a desktop whose residents cannot.
   */
  workWithChats?: 'on' | 'off' | 'policy'
}

/** The settings of the person's long-lived agents. Each member is null until someone chooses. */
export type ResidentsSettings = {
  /** Whether they are turned on. Null reads as off. */
  enabled: boolean | null
  /** The CLI and model that their chats run on; null for the default. An empty `model` is the CLI's own default. */
  model: { cli: string; model: string } | null
  /** Whether they may see and work with the person's other chats, on every machine. Null reads as off. */
  workWithChats: boolean | null
}

export const RESIDENT_NAME_MAX_CHARS = 40
export const RESIDENT_JOB_MAX_CHARS = 4_000
export const RESIDENT_ROUTINE_TITLE_MAX_CHARS = 120
export const RESIDENT_ROUTINE_PROMPT_MAX_CHARS = 16_000

type Refusals = 'not_found' | 'conflict'

export type StudioResidentsMethodMap = {
  /** Answered while they are off too: the snapshot then says so and names nobody. */
  'residents.list': { params: Record<string, never>; result: ResidentsSnapshot }
  /** Make one. `job` is what it should look after, which its chat starts with. */
  'residents.create': {
    params: Commanded<{ name: string; look: ResidentLook; painting: string; job?: string }>
    result: { resident: Resident }
    errors: Refusals
  }
  'residents.update': {
    params: Commanded<{ id: string; name?: string; look?: ResidentLook; painting?: string }>
    result: { resident: Resident }
    errors: Refusals
  }
  /** Delete one with its chat, folder and routines. The computer stays. */
  'residents.delete': { params: Commanded<{ id: string }>; result: Record<string, never>; errors: Refusals }
  /** Wake the computer and make the chat if there is none, so that the answer's `chat` can be opened. */
  'residents.open': { params: Commanded<{ id: string }>; result: { resident: Resident }; errors: Refusals }
  'residents.seen': { params: Commanded<{ id: string }>; result: Record<string, never>; errors: Refusals }
  /** Make a routine, or change the one that `id` names. */
  'residents.routine.save': {
    params: Commanded<{ id?: string; residentId: string; title: string; prompt: string; schedule: ResidentSchedule }>
    result: { routine: ResidentRoutine }
    errors: Refusals
  }
  'residents.routine.pause': {
    params: Commanded<{ id: string; paused: boolean }>
    result: { routine: ResidentRoutine }
    errors: Refusals
  }
  'residents.routine.run': { params: Commanded<{ id: string }>; result: Record<string, never>; errors: Refusals }
  'residents.routine.delete': { params: Commanded<{ id: string }>; result: Record<string, never>; errors: Refusals }
  /** What the person typed for a key that the resident waits for. */
  'residents.key.save': {
    params: Commanded<{ id: string; name: string; value: string }>
    result: Record<string, never>
    errors: Refusals
  }
  /** Turn down a key that the resident waits for, or forget one that it holds. */
  'residents.key.forget': {
    params: Commanded<{ id: string; name: string }>
    result: Record<string, never>
    errors: Refusals
  }
  /** Let the resident write to a chat with full access that it asked about. */
  'residents.chat.allow': {
    params: Commanded<{ id: string; chat: string }>
    result: Record<string, never>
    errors: Refusals
  }
  /** Say no to that, or take a yes back. */
  'residents.chat.forbid': {
    params: Commanded<{ id: string; chat: string }>
    result: Record<string, never>
    errors: Refusals
  }
  /** Ask Docker whether the computer could run now. Nothing is made, started or installed for it. */
  'residents.computer.check': { params: Record<string, never>; result: ResidentComputerCheck }
  /** Delete the container with every file and login in it. The residents stay and start afresh. */
  'residents.computer.delete': { params: Commanded<object>; result: Record<string, never>; errors: Refusals }
}

export type StudioResidentsMethod = keyof StudioResidentsMethodMap

export type StudioResidentsTopicMap = {
  /** Everything, whole, on subscribing and again on every change. */
  'residents.changed': { params: Record<string, never>; payload: ResidentsSnapshot; stream: 'push' }
}

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
const id = (value: unknown): value is string => text(value, 200)
// A part or a painting is named by its id. An id that a client does not know
// is drawn as the first of its kind, so a newer client's choice is kept.
const partId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/u.test(value)

/** A look read from any payload, or null when a part of it is missing or not an id. */
export function parseResidentLook(value: unknown): ResidentLook | null {
  if (!record(value)) return null
  const { colour, ears, head, eyes, snout } = value
  return partId(colour) && partId(ears) && partId(head) && partId(eyes) && partId(snout)
    ? { colour, ears, head, eyes, snout }
    : null
}

const NAME = `"name" is a name of 1 to ${RESIDENT_NAME_MAX_CHARS} characters.`
const LOOK = '"look" names a colour, ears, head, eyes and snout, each by its id.'
const KEY = '"id" names the agent, and "name" one of its keys.'
const PAINTING = '"painting" names a painting by its id.'

const commanded = commandedBy(id, COMMAND_ID)

const named = commanded((value) => (id(value.id) ? studioParams({ id: value.id }) : refuse('"id" must be given.')))

const aboutChat = commanded((value) =>
  id(value.id) && typeof value.chat === 'string' && parseChatAddress(value.chat)
    ? studioParams({ id: value.id, chat: value.chat })
    : refuse('"id" names the agent, and "chat" a chat by its address.'),
)

const RESIDENTS_OWNER =
  "The person's agents are signed in to the person's own accounts, so only the owner sees and runs them."
const read = {
  scope: 'workspaces:read',
  mutation: false,
  capability: STUDIO_RESIDENTS_CAPABILITY,
  owner: RESIDENTS_OWNER,
} as const
const operate = { ...read, scope: 'workspaces:operate', mutation: true } as const

export const STUDIO_RESIDENTS_METHODS: StudioMethodTable<StudioResidentsMethodMap> = {
  'residents.list': { ...read, params: studioNoParams },
  'residents.create': {
    ...operate,
    params: commanded((value) => {
      if (!text(value.name, RESIDENT_NAME_MAX_CHARS)) return refuse(NAME)
      const look = parseResidentLook(value.look)
      if (!look) return refuse(LOOK)
      if (!partId(value.painting)) return refuse(PAINTING)
      if (value.job !== undefined && (typeof value.job !== 'string' || value.job.length > RESIDENT_JOB_MAX_CHARS))
        return refuse(`"job" is at most ${RESIDENT_JOB_MAX_CHARS} characters.`)
      const job = value.job?.trim()
      return studioParams({ name: value.name.trim(), look, painting: value.painting, ...(job ? { job } : {}) })
    }),
  },
  'residents.update': {
    ...operate,
    params: commanded((value) => {
      if (!id(value.id)) return refuse('"id" must be given.')
      if (value.name !== undefined && !text(value.name, RESIDENT_NAME_MAX_CHARS)) return refuse(NAME)
      const look = value.look === undefined ? undefined : parseResidentLook(value.look)
      if (look === null) return refuse(LOOK)
      if (value.painting !== undefined && !partId(value.painting)) return refuse(PAINTING)
      return studioParams({
        id: value.id,
        ...(value.name !== undefined ? { name: value.name.trim() } : {}),
        ...(look ? { look } : {}),
        ...(value.painting !== undefined ? { painting: value.painting } : {}),
      })
    }),
  },
  'residents.delete': { ...operate, params: named },
  'residents.open': { ...operate, params: named },
  'residents.seen': { ...operate, params: named },
  'residents.routine.save': {
    ...operate,
    params: commanded((value) => {
      if (value.id !== undefined && !id(value.id)) return refuse('"id" names the routine to change.')
      if (!id(value.residentId)) return refuse('"residentId" names the agent whose routine it is.')
      if (!text(value.title, RESIDENT_ROUTINE_TITLE_MAX_CHARS))
        return refuse(`"title" is a title of 1 to ${RESIDENT_ROUTINE_TITLE_MAX_CHARS} characters.`)
      if (!text(value.prompt, RESIDENT_ROUTINE_PROMPT_MAX_CHARS))
        return refuse(`"prompt" says what to do, in 1 to ${RESIDENT_ROUTINE_PROMPT_MAX_CHARS} characters.`)
      const schedule = value.schedule
      if (!record(schedule) || !text(schedule.cron, 500) || !text(schedule.timezone, 100))
        return refuse('"schedule" needs a "cron" and a "timezone".')
      return studioParams({
        ...(value.id !== undefined ? { id: value.id } : {}),
        residentId: value.residentId,
        title: value.title.trim(),
        prompt: value.prompt,
        schedule: { cron: schedule.cron, timezone: schedule.timezone },
      })
    }),
  },
  'residents.routine.pause': {
    ...operate,
    params: commanded((value) =>
      id(value.id) && typeof value.paused === 'boolean'
        ? studioParams({ id: value.id, paused: value.paused })
        : refuse('"id" names the routine, and "paused" is true or false.'),
    ),
  },
  'residents.routine.run': { ...operate, params: named },
  'residents.routine.delete': { ...operate, params: named },
  'residents.key.save': {
    ...operate,
    params: commanded((value) => {
      if (!id(value.id) || !isStudioSecretName(value.name)) return refuse(KEY)
      if (typeof value.value !== 'string' || value.value.length > STUDIO_SECRET_LIMITS.valueChars)
        return refuse(`"value" is a text of at most ${STUDIO_SECRET_LIMITS.valueChars} characters.`)
      return studioParams({ id: value.id, name: value.name, value: value.value })
    }),
  },
  'residents.key.forget': {
    ...operate,
    params: commanded((value) =>
      id(value.id) && isStudioSecretName(value.name) ? studioParams({ id: value.id, name: value.name }) : refuse(KEY),
    ),
  },
  'residents.chat.allow': { ...operate, params: aboutChat },
  'residents.chat.forbid': { ...operate, params: aboutChat },
  'residents.computer.check': { ...read, params: studioNoParams },
  'residents.computer.delete': { ...operate, params: commanded(() => studioParams({})) },
}

export const STUDIO_RESIDENTS_TOPICS: StudioTopicTable<StudioResidentsTopicMap> = {
  'residents.changed': {
    scope: 'workspaces:read',
    capability: STUDIO_RESIDENTS_CAPABILITY,
    owner: RESIDENTS_OWNER,
    push: true,
    params: studioNoParams,
  },
}

import {
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_RESIDENT_COMPUTER_CAPABILITY } from './handshake.js'
import { RESIDENT_JOB_MAX_CHARS, RESIDENT_NAME_MAX_CHARS } from './residents.js'

// The computer that the person's long-lived agents share, served by the
// BuildDog server in their container (docs/design/long-lived-agents.md): each
// one's chat, made once, and its tab of the one browser, which a client can
// watch and take control of.
//
// Watching, control and input belong to a connection, as a terminal's keys do:
// they carry no command id, and control ends when the connection closes. What
// the person types goes to the page alone and is never logged.

export type ComputerView = {
  /** Whether there is a browser at all: none where a policy turned the browser off. */
  available: boolean
  /** Whether this resident has a page open. */
  open: boolean
  url: string | null
  title: string | null
  /** Who has the mouse: the agent, this client, or another client. */
  control: 'agent' | 'you' | 'someone-else'
  /** What the agent asked the person to do, until they hand back. */
  help: { reason: string; since: number } | null
}

/** One picture of the page. `width` and `height` are the page's own pixels, which input is given in. */
export type ComputerFrame = {
  seq: number
  /** Base64. */
  jpeg: string
  width: number
  height: number
}

export type ComputerInput =
  | { kind: 'pointer'; type: 'down' | 'up' | 'move'; x: number; y: number; button?: 'left' | 'right'; clicks?: number }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number }
  /** `modifiers` is a bit field: 1 Alt, 2 Control, 4 Meta, 8 Shift. */
  | { kind: 'key'; type: 'down' | 'up'; key: string; code?: string; modifiers?: number }
  | { kind: 'text'; text: string }

export type ComputerDestination = { url: string } | { go: 'back' | 'forward' | 'reload' }

/** The most events that one `computer.input` carries. */
export const COMPUTER_INPUT_MAX_EVENTS = 100
/** The longest text that one event types or pastes. */
export const COMPUTER_INPUT_MAX_TEXT = 10_000
export const COMPUTER_FRAME_MIN_WIDTH = 160
export const COMPUTER_FRAME_MAX_WIDTH = 2_560

type Refusals = 'not_found' | 'conflict'

export type StudioResidentComputerMethodMap = {
  /** A resident's chat, made the first time. `job` is what it should look after. */
  'resident.chat': {
    params: { commandId: string; id: string; name: string; job?: string; model?: { cli: string; model: string } }
    result: { workspaceId: string; agentId: string; created: boolean }
    errors: Refusals
  }
  /** Delete a resident's chat and folder, and close its tab. */
  'resident.forget': { params: { commandId: string; id: string }; result: Record<string, never>; errors: Refusals }
  'computer.state': { params: { resident: string }; result: ComputerView; errors: Refusals }
  /** Take the mouse from the agent. Refused `conflict` while another client has it. */
  'computer.take': { params: { resident: string }; result: ComputerView; errors: Refusals }
  'computer.handBack': { params: { resident: string }; result: ComputerView; errors: Refusals }
  /** Refused `conflict` from a client that does not have control, as `computer.navigate` is. */
  'computer.input': {
    params: { resident: string; events: ComputerInput[] }
    result: Record<string, never>
    errors: Refusals
  }
  'computer.navigate': {
    params: { resident: string; to: ComputerDestination }
    result: ComputerView
    errors: Refusals
  }
  /** The client drew this frame, so the next may be sent. */
  'computer.frameSeen': {
    params: { resident: string; seq: number }
    result: Record<string, never>
    errors: Refusals
  }
  /** Close the browser cleanly, so that it writes its logins, before the container stops. */
  'computer.close': { params: { commandId: string }; result: Record<string, never>; errors: Refusals }
}

export type StudioResidentComputerMethod = keyof StudioResidentComputerMethodMap

export type StudioResidentComputerTopicMap = {
  /** The view as this client sees it, on subscribing and again on every change. */
  'computer.changed': { params: { resident: string }; payload: ComputerView; stream: 'push' }
  /** Pictures of the page, the newest only, each after the last was seen (`computer.frameSeen`). */
  'computer.frames': { params: { resident: string; maxWidth: number }; payload: ComputerFrame; stream: 'push' }
}

const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown, limit = 100_000): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
const whole = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max

/** One event read from any payload, or null when it is not one. */
export function parseComputerInput(value: unknown): ComputerInput | null {
  if (!isRecord(value)) return null
  const { kind, type, x, y } = value
  if (kind === 'pointer') {
    const { button, clicks } = value
    if ((type !== 'down' && type !== 'up' && type !== 'move') || !finite(x) || !finite(y)) return null
    if (button !== undefined && button !== 'left' && button !== 'right') return null
    if (clicks !== undefined && !whole(clicks, 1, 3)) return null
    return { kind, type, x, y, ...(button ? { button } : {}), ...(clicks ? { clicks } : {}) }
  }
  if (kind === 'wheel')
    return finite(x) && finite(y) && finite(value.dx) && finite(value.dy)
      ? { kind, x, y, dx: value.dx, dy: value.dy }
      : null
  if (kind === 'key') {
    const { key, code, modifiers } = value
    if ((type !== 'down' && type !== 'up') || typeof key !== 'string' || key.length < 1 || key.length > 40) return null
    if (code !== undefined && (typeof code !== 'string' || code.length > 40)) return null
    if (modifiers !== undefined && !whole(modifiers, 0, 15)) return null
    return { kind, type, key, ...(code ? { code } : {}), ...(modifiers ? { modifiers } : {}) }
  }
  if (kind === 'text')
    return typeof value.text === 'string' && value.text.length > 0 && value.text.length <= COMPUTER_INPUT_MAX_TEXT
      ? { kind, text: value.text }
      : null
  return null
}

function destination(value: unknown): ComputerDestination | null {
  if (!isRecord(value)) return null
  if (value.go === 'back' || value.go === 'forward' || value.go === 'reload') return { go: value.go }
  // Only the web: a `file:` or `chrome:` address would show the container's own.
  return typeof value.url === 'string' && value.url.length <= 4_096 && /^https?:\/\/[^\s/]/iu.test(value.url)
    ? { url: value.url }
    : null
}

const RESIDENT = '"resident" names the agent, by its id.'
const COMMAND = '"commandId" must be a string of 1 to 200 characters.'

function ofResident<P extends object>(
  more: (value: Record<string, unknown>) => StudioParsed<P>,
): (value: Record<string, unknown>) => StudioParsed<P & { resident: string }> {
  return (value) => {
    if (!id(value.resident)) return refuse(RESIDENT)
    const parsed = more(value)
    return parsed.ok ? studioParams({ ...parsed.params, resident: value.resident }) : parsed
  }
}
const residentOnly = ofResident(() => studioParams({}))

const COMPUTER_OWNER =
  "The agents' browser is signed in to the person's own accounts, so only the owner watches it and takes control."
const held = {
  scope: null,
  mutation: false,
  capability: STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  owner: COMPUTER_OWNER,
} as const
const command = { ...held, mutation: true } as const

export const STUDIO_RESIDENT_COMPUTER_METHODS: StudioMethodTable<StudioResidentComputerMethodMap> = {
  'resident.chat': {
    ...command,
    params: (value) => {
      if (!id(value.commandId)) return refuse(COMMAND)
      // It is a folder's name in the container's home, so it is held to letters, digits and dashes.
      if (typeof value.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/u.test(value.id))
        return refuse('"id" is letters, digits and dashes.')
      if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > RESIDENT_NAME_MAX_CHARS)
        return refuse(`"name" is a name of 1 to ${RESIDENT_NAME_MAX_CHARS} characters.`)
      if (value.job !== undefined && (typeof value.job !== 'string' || value.job.length > RESIDENT_JOB_MAX_CHARS))
        return refuse(`"job" is at most ${RESIDENT_JOB_MAX_CHARS} characters.`)
      const model = value.model
      if (
        model !== undefined &&
        (!isRecord(model) || !id(model.cli) || typeof model.model !== 'string' || model.model.length > 200)
      )
        return refuse('"model" names a "cli" and its "model".')
      return studioParams({
        commandId: value.commandId,
        id: value.id,
        name: value.name.trim(),
        ...(value.job ? { job: value.job } : {}),
        ...(model ? { model: { cli: model.cli as string, model: model.model as string } } : {}),
      })
    },
  },
  'resident.forget': {
    ...command,
    params: (value) =>
      id(value.commandId) && id(value.id)
        ? studioParams({ commandId: value.commandId, id: value.id })
        : refuse(id(value.commandId) ? '"id" names the agent.' : COMMAND),
  },
  'computer.state': { ...held, params: residentOnly },
  'computer.take': { ...held, params: residentOnly },
  'computer.handBack': { ...held, params: residentOnly },
  'computer.input': {
    ...held,
    params: ofResident((value) => {
      if (!Array.isArray(value.events) || value.events.length > COMPUTER_INPUT_MAX_EVENTS)
        return refuse(`"events" is a list of at most ${COMPUTER_INPUT_MAX_EVENTS} events.`)
      const events: ComputerInput[] = []
      for (const entry of value.events) {
        const event = parseComputerInput(entry)
        // The event is not repeated in the refusal: it may be what the person typed.
        if (!event) return refuse('One of the "events" is not a pointer, wheel, key or text event.')
        events.push(event)
      }
      return studioParams({ events })
    }),
  },
  'computer.navigate': {
    ...held,
    params: ofResident((value) => {
      const to = destination(value.to)
      return to ? studioParams({ to }) : refuse('"to" is an http or https "url", or "go": back, forward or reload.')
    }),
  },
  'computer.frameSeen': {
    ...held,
    params: ofResident((value) =>
      whole(value.seq, 0, Number.MAX_SAFE_INTEGER)
        ? studioParams({ seq: value.seq })
        : refuse('"seq" is the number of the frame that was drawn.'),
    ),
  },
  'computer.close': {
    ...command,
    params: (value) => (id(value.commandId) ? studioParams({ commandId: value.commandId }) : refuse(COMMAND)),
  },
}

const followed = {
  scope: null,
  capability: STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  owner: COMPUTER_OWNER,
  push: true,
} as const

export const STUDIO_RESIDENT_COMPUTER_TOPICS: StudioTopicTable<StudioResidentComputerTopicMap> = {
  'computer.changed': { ...followed, params: residentOnly },
  'computer.frames': {
    ...followed,
    params: ofResident((value) =>
      whole(value.maxWidth, COMPUTER_FRAME_MIN_WIDTH, COMPUTER_FRAME_MAX_WIDTH)
        ? studioParams({ maxWidth: value.maxWidth })
        : refuse(`"maxWidth" is from ${COMPUTER_FRAME_MIN_WIDTH} to ${COMPUTER_FRAME_MAX_WIDTH} pixels.`),
    ),
  },
}

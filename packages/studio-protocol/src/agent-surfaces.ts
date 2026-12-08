import {
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_AGENT_SURFACES_CAPABILITY } from './handshake.js'
import { parseStudioConversationKey, type StudioConversationKey } from './key.js'
import { parseStudioSurfaceUp, type StudioSurfacePush, type StudioSurfaceUp } from './surfaces.js'

// The surfaces that a chat's agent draws in its chat, with the tools
// `surface.show`, `surface.ask`, `surface.update` and `surface.close` on
// BuildDog's MCP server. A surface is A2UI 1.0 data for BuildDog's catalogue,
// the same data that an extension's surface panel is (`surfaces.ts`), and
// every client draws it with its own controls through the surface reader.
//
// It is a record of its chat, kept on the Studio that the chat lives on, so
// every client that follows the chat draws the same surface: after a
// reconnect, on a paired machine and in a browser tab. The agent names each
// of its surfaces with an id of its own, unique in its chat, which its call
// carries, so a client finds the surface of a call while the call still runs.
//
// A client follows one surface with the push `agentSurfaces.surface`. As with
// a panel, each envelope names a viewer id that the Studio made, and the first
// under it is the surface's snapshot. Beside the envelopes, a `state` push
// says whether the surface still takes presses: an asking surface is answered
// by its first press and keeps the choice, and a closed one stays readable.
//
// A press goes up with `agentSurfaces.act`. Following a surface needs
// `conversation:read`, as reading the chat does. Sending a press is open to
// the same readers, so that a client that may only look hears in words why
// its press was refused: the Studio itself requires `conversation:operate`
// of the press, judged from the connection's grant as it stands then, since
// a press is input for the chat's agent. Offered as `agent-surfaces`.

/** One surface of one chat: the chat's key and the id that its agent gave the surface. */
export type StudioAgentSurfaceRef = { key: StudioConversationKey; surfaceId: string }

/**
 * Whether a surface takes presses now. `open` takes them; an asking surface
 * is `answered` by its first press and keeps that choice; a `closed` one was
 * closed by its agent, or stopped being waited on, and stays readable.
 */
export type StudioAgentSurfaceState =
  | {
      state: 'open'
      /** `ask`: the agent waits on the first press. `show`: each press is sent to the agent as its next message. */
      mode: 'show' | 'ask'
      /** The newest press sent to the agent from a showing surface, as the person reads it. */
      sent?: StudioAgentSurfacePress
    }
  | { state: 'answered'; choice: StudioAgentSurfacePress }
  | { state: 'closed'; choice?: StudioAgentSurfacePress }

/** A press as the person reads it: the text of what was pressed, and who pressed it. */
export type StudioAgentSurfacePress = {
  /** The pressed control's own text, or the action's name when it has none. */
  label: string
  /** The paired device or browser tab that pressed it, by its name; null for the person's own window. */
  by: string | null
  at: number
  /** A press on a showing surface while its agent was in a turn: it reaches the agent once the turn ends. */
  waiting?: boolean
}

/** What `agentSurfaces.surface` pushes: an envelope or a sentence, as for a panel, and the surface's state. */
export type StudioAgentSurfacePush = StudioSurfacePush | ({ type: 'state' } & StudioAgentSurfaceState)

/** The longest surface id: the agent's own name for the surface. */
export const STUDIO_AGENT_SURFACE_ID_MAX = 64
const SURFACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u

/** Whether a value is a surface id that an agent may give. */
export function isStudioAgentSurfaceId(value: unknown): value is string {
  return typeof value === 'string' && SURFACE_ID.test(value)
}

export type StudioAgentSurfacesMethodMap = {
  /**
   * One press up, for the viewer id of the newest envelope that the client
   * applied. Answered once the Studio has taken it; the answer to the press
   * comes down in an envelope, as a panel's does.
   */
  'agentSurfaces.act': {
    params: { viewer: string; up: StudioSurfaceUp; commandId: string }
    result: Record<string, never>
  }
}

export type StudioAgentSurfacesMethod = keyof StudioAgentSurfacesMethodMap

export type StudioAgentSurfacesTopicMap = {
  /** One surface that a chat's agent drew, while subscribed. */
  'agentSurfaces.surface': { params: StudioAgentSurfaceRef; payload: StudioAgentSurfacePush; stream: 'push' }
}

const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200

export const STUDIO_AGENT_SURFACES_METHODS: StudioMethodTable<StudioAgentSurfacesMethodMap> = {
  'agentSurfaces.act': {
    scope: 'conversation:read',
    mutation: true,
    capability: STUDIO_AGENT_SURFACES_CAPABILITY,
    params: (value) => {
      if (!id(value.viewer)) return refuse('"viewer" is the viewer id that the newest envelope carried.')
      if (!id(value.commandId)) return refuse('"commandId" is the client\'s id for this press.')
      const up = parseStudioSurfaceUp(value.up)
      if (!up.ok) return up
      return studioParams({ viewer: value.viewer, up: up.params, commandId: value.commandId })
    },
  },
}

export const STUDIO_AGENT_SURFACES_TOPICS: StudioTopicTable<StudioAgentSurfacesTopicMap> = {
  'agentSurfaces.surface': {
    scope: 'conversation:read',
    capability: STUDIO_AGENT_SURFACES_CAPABILITY,
    push: true,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      if (!key) return refuse('"key" names the chat whose agent drew the surface.')
      if (!isStudioAgentSurfaceId(value.surfaceId))
        return refuse('"surfaceId" is the id that the agent gave the surface.')
      return studioParams({ key, surfaceId: value.surfaceId })
    },
  },
}

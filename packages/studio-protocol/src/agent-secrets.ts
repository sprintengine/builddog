import {
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_AGENT_SECRETS_CAPABILITY } from './handshake.js'
import { parseStudioConversationKey, type StudioConversationKey } from './key.js'

// The passwords, API keys and other secrets that a chat's agent asks the
// person for, with `secret.ask` on BuildDog's MCP server.
//
// An ask is a record of its chat, kept on the Studio that the chat lives on:
// what the agent wants, why, and where the value goes. A client follows the
// asks of one chat with the push `agentSecrets.asks`, which sends all of them
// on each change, and draws a card for each. The person's answer goes up with
// `agentSecrets.save` or `agentSecrets.dismiss`, which are methods of their
// own so that a value never travels as a surface's action, which the chat's
// record and its agent both see.
//
// A value goes up once and never comes down: no push, answer or method here
// carries one. Following needs `conversation:read`. Answering needs
// `conversation:operate`, as sending in the chat does. Offered as
// `agent-secrets`; a client of a Studio without it draws no card.

/** Where a saved value goes. BuildDog says it to the person in its own words, never in the agent's. */
export type StudioSecretUse =
  /** BuildDog sends it to these https origins itself, and the agent is never given it. */
  | { kind: 'site'; sites: string[] }
  /** A private file for a short time, which the agent's commands can read. */
  | { kind: 'file' }

export type StudioSecretField = {
  name: string
  label: string
  /** Whether what is typed is hidden: a user name beside a password is not. */
  hidden: boolean
  optional: boolean
}

/**
 * `waiting` for the person, `saved` and in use, `declined` by the person, or
 * `gone`: saved once, and since forgotten by the person, by time, or with a
 * restart of a server that keeps such a value in memory only.
 */
export type StudioSecretState = 'waiting' | 'saved' | 'declined' | 'gone'

export type StudioSecretAsk = {
  /** The agent's own name for it, unique in its chat. */
  name: string
  title: string
  reason: string
  /** The https page where the person makes or finds the value. */
  url?: string
  use: StudioSecretUse
  fields: StudioSecretField[]
  state: StudioSecretState
  /** The paired device or browser tab that answered, by its name; null for the person's own window. */
  by?: string | null
  /** When a saved value is forgotten by itself. */
  expiresAt?: number
}

export const STUDIO_SECRET_LIMITS = {
  nameChars: 64,
  titleChars: 120,
  reasonChars: 400,
  fields: 8,
  valueChars: 16 * 1024,
  sites: 16,
} as const

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u

/** Whether a value is a name that an agent may give an ask, or one of its fields. */
export function isStudioSecretName(value: unknown): value is string {
  return typeof value === 'string' && NAME.test(value)
}

export type StudioAgentSecretsMethodMap = {
  /** What the person typed, by field. Answered once it is kept; the ask's new state comes down with the push. */
  'agentSecrets.save': {
    params: { key: StudioConversationKey; name: string; values: Record<string, string>; commandId: string }
    result: Record<string, never>
    /** `conflict`: the ask was answered already, or what was typed cannot be used, in a sentence for the person. */
    errors: 'not_found' | 'conflict'
  }
  /** Decline an ask that waits, or forget what was saved for one. */
  'agentSecrets.dismiss': {
    params: { key: StudioConversationKey; name: string; commandId: string }
    result: Record<string, never>
    /** `conflict`: the ask was answered already, or what was typed cannot be used, in a sentence for the person. */
    errors: 'not_found' | 'conflict'
  }
}

export type StudioAgentSecretsMethod = keyof StudioAgentSecretsMethodMap

export type StudioAgentSecretsTopicMap = {
  /** Every ask of one chat, at once and then on each change. */
  'agentSecrets.asks': {
    params: { key: StudioConversationKey }
    payload: { asks: StudioSecretAsk[] }
    stream: 'push'
  }
}

const commandId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200

const operate = {
  scope: 'conversation:operate',
  mutation: true,
  capability: STUDIO_AGENT_SECRETS_CAPABILITY,
} as const

const NO_KEY = '"key" names the chat whose agent asked.'
const NO_NAME = '"name" is the name that the agent gave the ask.'
const NO_COMMAND = '"commandId" is the client\'s id for this answer.'

export const STUDIO_AGENT_SECRETS_METHODS: StudioMethodTable<StudioAgentSecretsMethodMap> = {
  'agentSecrets.save': {
    ...operate,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      if (!key) return refuse(NO_KEY)
      if (!isStudioSecretName(value.name)) return refuse(NO_NAME)
      if (!commandId(value.commandId)) return refuse(NO_COMMAND)
      const given = value.values
      // A refusal never quotes what it refuses: it may be the secret.
      if (given === null || typeof given !== 'object' || Array.isArray(given))
        return refuse('"values" is what was typed, by field.')
      const entries = Object.entries(given)
      if (entries.length === 0 || entries.length > STUDIO_SECRET_LIMITS.fields)
        return refuse(`"values" holds 1 to ${STUDIO_SECRET_LIMITS.fields} fields.`)
      const values: Record<string, string> = {}
      for (const [field, typed] of entries) {
        if (!isStudioSecretName(field)) return refuse('A field in "values" is not one that the agent asked for.')
        if (typeof typed !== 'string' || typed.length > STUDIO_SECRET_LIMITS.valueChars)
          return refuse(`Each value is text of at most ${STUDIO_SECRET_LIMITS.valueChars} characters.`)
        values[field] = typed
      }
      return studioParams({ key, name: value.name, values, commandId: value.commandId })
    },
  },
  'agentSecrets.dismiss': {
    ...operate,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      if (!key) return refuse(NO_KEY)
      if (!isStudioSecretName(value.name)) return refuse(NO_NAME)
      if (!commandId(value.commandId)) return refuse(NO_COMMAND)
      return studioParams({ key, name: value.name, commandId: value.commandId })
    },
  },
}

export const STUDIO_AGENT_SECRETS_TOPICS: StudioTopicTable<StudioAgentSecretsTopicMap> = {
  'agentSecrets.asks': {
    scope: 'conversation:read',
    capability: STUDIO_AGENT_SECRETS_CAPABILITY,
    push: true,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      return key ? studioParams({ key }) : refuse(NO_KEY)
    },
  },
}

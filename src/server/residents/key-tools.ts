import { toolResult, type ToolCall, type ToolDefinition } from '../../../packages/client-runtime/src/public'
import type { ResidentKey } from '../../../packages/studio-protocol/src/public'
import type { BrokerFetch } from '../../main/module-host/broker-http'
import {
  HEADER_VALUE_UNSAFE,
  normalizeSecretRequest,
  secretRequestTarget,
  sendWithSecret,
} from '../../main/module-host/secret-request'
import { copy } from '../../shared/copy'
import {
  SECRET_ASK_PROPERTIES,
  SECRET_FETCH_SCHEMA,
  readSecretAsk,
  secretFetchInit,
} from '../agent-secrets/agent-secret-tools'
import { SECRET_RESPONSE_LIMIT_BYTES } from '../agent-secrets/agent-secrets'
import { openSecret, sealSecret, type SecretCipher } from '../platform/secret-cipher'

// The keys for web APIs that the person gives a long-lived agent
// (docs/design/long-lived-agents.md). The desktop keeps them, sealed with the
// operating system's own protection, and makes the web requests itself. The
// agents' container never has a value: the person's own client hands it to
// this server, and what goes back into the container is a service's answer
// with the value taken out.
//
// A key is kept until the person forgets it or its agent is deleted. It
// belongs to the agent whose chat the container's server proved. The agents
// all run as one user there, so that keeps their keys in order and is no wall
// between them.
//
// Where the desktop has no protected place, none of this is offered, and
// `secret.ask` in the container keeps a key in memory as it does anywhere else.
//
// No value is ever put in a log line, an answer or an error.

export const KEY_TOOLSET = 'key'

/** A key as the desktop's record holds it. */
export type KeptResidentKey = ResidentKey & {
  /** The value as the desktop's cipher sealed it, in base64, once it is saved. */
  sealed?: string
}

/** The most keys that one agent asks for at a time, and the most that it holds. */
const MAX_WAITING = 10
const MAX_KEYS = 50

export type ResidentKeysDeps = {
  cipher: SecretCipher | null
  /** The agent whose chat this is, or null for any other chat, and while the agents are off. */
  residentOf(chat: NonNullable<ToolCall['conversation']>): Promise<string | null>
  /** An agent's keys, as the record holds them; null once it is deleted. */
  keysOf(residentId: string): KeptResidentKey[] | null
  /** An agent's keys are these from now on. */
  setKeys(residentId: string, keys: KeptResidentKey[]): void
  /** Put a message of the person's in the agent's chat. */
  tell(residentId: string, message: string): void
  fetch?: BrokerFetch
}

type Answered = { ok: true } | { ok: false; code: 'not_found' | 'conflict' | 'invalid_params'; message: string }

/** A key as a client and its agent read it. */
export function residentKeyView({ sealed: _sealed, ...key }: KeptResidentKey): ResidentKey {
  return key
}

export function createResidentKeys(deps: ResidentKeysDeps) {
  const words = copy.server.residentKeys
  const fetchImpl: BrokerFetch = deps.fetch ?? ((input, init) => fetch(input, init))
  /** Whether this desktop has a place to keep a key where the agents' own programs cannot read it. */
  const available = (): boolean => deps.cipher !== null && !deps.cipher.keyBesideData && deps.cipher.available()

  const keyOf = (residentId: string, name: string) => deps.keysOf(residentId)?.find((key) => key.name === name)
  const without = (residentId: string, name: string) =>
    (deps.keysOf(residentId) ?? []).filter((key) => key.name !== name)

  /** What the person typed for a key that waits. The refusals are sentences for them. */
  async function save(residentId: string, name: string, typed: string): Promise<Answered> {
    const waiting = keyOf(residentId, name)
    if (!waiting) return { ok: false, code: 'not_found', message: words.askGone }
    if (waiting.state !== 'waiting') return { ok: false, code: 'conflict', message: words.alreadyAnswered }
    const value = typed.trim()
    if (!value) return { ok: false, code: 'invalid_params', message: words.empty }
    if (HEADER_VALUE_UNSAFE.test(value)) return { ok: false, code: 'invalid_params', message: words.unsendable }
    const sealed = available() ? await sealSecret(deps.cipher!, value).catch(() => null) : null
    if (!sealed) return { ok: false, code: 'conflict', message: words.couldNotKeep }
    // Another device may have answered, or the agent may have been deleted, while it was sealed.
    if (keyOf(residentId, name) !== waiting) return { ok: false, code: 'conflict', message: words.alreadyAnswered }
    deps.setKeys(
      residentId,
      deps
        .keysOf(residentId)!
        .map((key) => (key === waiting ? { ...key, state: 'saved', sealed: sealed.toString('base64') } : key)),
    )
    deps.tell(residentId, words.toldSaved(waiting.title, name, waiting.sites))
    return { ok: true }
  }

  /** The person turns a key down, or takes one back. */
  function forget(residentId: string, name: string): Answered {
    const key = keyOf(residentId, name)
    if (!key) return { ok: false, code: 'not_found', message: words.askGone }
    deps.setKeys(residentId, without(residentId, name))
    // One that it held is missed when it is next used. One that it waits for is worth telling.
    if (key.state === 'waiting') deps.tell(residentId, words.toldDeclined(key.title, name))
    return { ok: true }
  }

  const success = (value: Record<string, unknown>) => toolResult.text(JSON.stringify(value, null, 2), value)
  const own =
    (run: (residentId: string, input: Record<string, unknown>) => ReturnType<ToolDefinition['handler']>) =>
    async (input: Record<string, unknown>, call: ToolCall) => {
      const residentId = call.conversation ? await deps.residentOf(call.conversation) : null
      return residentId ? run(residentId, input) : toolResult.error('not_allowed', words.onlyAnAgentsOwnChat)
    }

  const { name, title, reason, url, sites } = SECRET_ASK_PROPERTIES
  const tools: ToolDefinition[] = [
    {
      name: 'ask',
      description:
        'Ask the person for an API key or a token for a web API, with a private card in this chat. The person’s home ' +
        'computer keeps it until they remove it, so a routine can use it weeks later. You are never given it: call ' +
        'key.fetch, and that computer sends the request. Prefer this to secret.ask, and never ask for a key in a ' +
        'message. Look at key.list first, because you may have it already. The call returns at once, and the ' +
        'answer reaches you as your next message: do other work or end your turn, and never poll.',
      inputSchema: {
        type: 'object',
        properties: { name, title, reason, url, sites },
        required: ['name', 'title', 'reason', 'sites'],
        additionalProperties: false,
      },
      handler: own(async (residentId, input) => {
        const ask = readSecretAsk({ ...input, sites: input.sites ?? [], file: undefined, fields: undefined })
        if (typeof ask === 'string' || ask.use.kind !== 'site')
          return toolResult.error('invalid_params', typeof ask === 'string' ? ask : words.badAsk)
        const keys = deps.keysOf(residentId) ?? []
        const known = keys.find((key) => key.name === ask.name)
        if (known)
          return toolResult.error(
            'conflict',
            known.state === 'saved' ? words.alreadyHeld(ask.name, known.sites) : words.stillWaiting,
          )
        if (keys.filter((key) => key.state === 'waiting').length >= MAX_WAITING || keys.length >= MAX_KEYS)
          return toolResult.error('conflict', words.tooMany)
        deps.setKeys(residentId, [
          ...keys,
          {
            name: ask.name,
            title: ask.title,
            reason: ask.reason,
            ...(ask.url ? { url: ask.url } : {}),
            sites: ask.use.sites,
            state: 'waiting',
          },
        ])
        return success({ name: ask.name, state: 'waiting', said: words.asked })
      }),
    },
    {
      name: 'list',
      description: 'List the keys that you hold or wait for: the name of each, and the sites that it may be sent to.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      mutates: false,
      handler: own(async (residentId) => success({ keys: (deps.keysOf(residentId) ?? []).map(residentKeyView) })),
    },
    {
      name: 'fetch',
      description:
        'Make a web request with a key that the person gave you with key.ask. Their home computer puts the key where ' +
        '`placement` says and sends the request, only to the sites that the person saw. You get the status, the ' +
        'headers and the body, with the key taken out. Redirects are refused, and so is an answer over 256 KB: ask ' +
        'the service for a page at a time.',
      inputSchema: SECRET_FETCH_SCHEMA,
      handler: own(async (residentId, input) => {
        const key = typeof input.name === 'string' ? keyOf(residentId, input.name) : undefined
        if (!key) return toolResult.error('not_found', words.noSuchKey)
        if (key.state !== 'saved') return toolResult.error('conflict', words.stillWaiting)
        try {
          const request = normalizeSecretRequest(secretFetchInit(input))
          const target = secretRequestTarget(typeof input.url === 'string' ? input.url : '')
          if (typeof target === 'string') return toolResult.error('invalid_params', target)
          const value =
            available() && key.sealed
              ? await openSecret(deps.cipher!, Buffer.from(key.sealed, 'base64')).catch(() => null)
              : null
          if (value === null) return toolResult.error('unavailable', words.couldNotOpen)
          const stored = { name: key.name, value, allowedOrigins: key.sites }
          const answer = await sendWithSecret(fetchImpl, stored, target, request, SECRET_RESPONSE_LIMIT_BYTES)
          return answer.ok
            ? success({ status: answer.status, headers: answer.headers, body: answer.body })
            : toolResult.error(answer.code, answer.message)
        } catch (error) {
          // A request whose shape is wrong: the sentence names the mistake, and never the key.
          return toolResult.error('invalid_params', error instanceof TypeError ? error.message : words.fetchFailed)
        }
      }),
    },
  ]
  return { available, save, forget, tools }
}

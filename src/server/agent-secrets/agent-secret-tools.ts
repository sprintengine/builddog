import {
  isStudioSecretName,
  STUDIO_SECRET_LIMITS,
  type StudioSecretField,
} from '../../../packages/studio-protocol/src/public'
import { normalizeAllowedOrigin } from '../../main/module-host/secret-request'
import { copy } from '../../shared/copy'
import type { ModuleSecretFetchInit } from '../../shared/modules/brokers'
import {
  isRecord,
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
  type McpToolResult,
} from '../../shared/modules/mcp-tools'
import { gatewayConversation } from '../tools/client-tool-gateway'
import type { AgentSecretChat, AgentSecretDraft, AgentSecrets, AgentSecretStatus } from './agent-secrets'

// The tools that a chat's agent asks the person for a password, an API key or
// another secret with: `secret.ask` draws a private card in the chat and
// answers at once, and `secret.fetch` makes a web request with a value that
// the agent is never given (agent-secrets.ts). No tool answers an ask or hands
// a value back: only a person can do the first, and nothing does the second.

export const SECRET_MUTATION_TOOL_NAMES = ['secret.ask', 'secret.fetch'] as const

/** The one field of an ask that names none. */
const ONLY_FIELD = 'value'

const NAME_SCHEMA = {
  type: 'string',
  pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$',
}

const words = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null

function fieldsOf(value: unknown): StudioSecretField[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > STUDIO_SECRET_LIMITS.fields) return null
  const fields: StudioSecretField[] = []
  for (const each of value) {
    if (!isRecord(each) || !isStudioSecretName(each.name) || fields.some((other) => other.name === each.name))
      return null
    const label = words(each.label, STUDIO_SECRET_LIMITS.titleChars)
    if (!label) return null
    fields.push({ name: each.name, label, hidden: each.hidden !== false, optional: each.optional === true })
  }
  return fields.some((field) => !field.optional) ? fields : null
}

/** An ask as a call gives it, or what is wrong with it. */
function draftOf(args: Record<string, unknown>): AgentSecretDraft | string {
  const said = copy.server.agentSecrets
  if (!isStudioSecretName(args.name)) return said.badName
  const title = words(args.title, STUDIO_SECRET_LIMITS.titleChars)
  const reason = words(args.reason, STUDIO_SECRET_LIMITS.reasonChars)
  if (!title || !reason) return said.titleAndReason(STUDIO_SECRET_LIMITS.titleChars, STUDIO_SECRET_LIMITS.reasonChars)
  let url: string | undefined
  if (args.url !== undefined) {
    const read = typeof args.url === 'string' && URL.canParse(args.url) ? new URL(args.url) : null
    if (read?.protocol !== 'https:' || read.username || read.password || read.href.length > 2048) return said.badUrl
    url = read.href
  }
  if ((args.sites === undefined) === (args.file !== true)) return said.sitesOrFile
  const base = { name: args.name, title, reason, ...(url ? { url } : {}) }
  if (args.sites !== undefined) {
    if (args.fields !== undefined) return said.fieldsForFile
    const sites = Array.isArray(args.sites) ? args.sites.map(normalizeAllowedOrigin) : []
    if (sites.length === 0 || sites.length > STUDIO_SECRET_LIMITS.sites || sites.includes(null))
      return said.badSites(STUDIO_SECRET_LIMITS.sites)
    return {
      ...base,
      use: { kind: 'site', sites: [...new Set(sites as string[])] },
      fields: [{ name: ONLY_FIELD, label: title, hidden: true, optional: false }],
    }
  }
  const fields =
    args.fields === undefined
      ? [{ name: ONLY_FIELD, label: title, hidden: true, optional: false }]
      : fieldsOf(args.fields)
  return fields ? { ...base, use: { kind: 'file' }, fields } : said.badFields(STUDIO_SECRET_LIMITS.fields)
}

function answered(name: string, status: AgentSecretStatus): McpToolResult {
  const said = copy.server.agentSecrets
  if (status.state === 'saved')
    return toolSuccess({
      ok: true,
      name,
      ...status,
      said: status.use.kind === 'site' ? said.savedForSites : said.savedAsFile,
    })
  const sentence = { waiting: said.stillWaiting, declined: said.declined, gone: said.gone }[status.state]
  return toolSuccess({ ok: true, name, state: status.state, said: sentence })
}

export function createAgentSecretTools(deps: {
  secrets: Pick<AgentSecrets, 'ask' | 'status' | 'fetch'>
  /** Whether an agent runs in a chat, where the card is drawn, and not in a terminal. */
  isChat(agent: AgentSecretChat): boolean
}): McpToolRegistration[] {
  const said = copy.server.agentSecrets
  /**
   * The chat that a call came from. It is the one that the connection's launch
   * token proved and never the ids that the connection declared: any program
   * on this machine can declare another chat's, and would use its secrets.
   */
  const chatOf = (context: McpConnectionContext | undefined): AgentSecretChat | McpToolResult => {
    const agent = gatewayConversation(context)
    if (!agent) return toolError('not_an_agent', said.notAnAgent)
    return deps.isChat(agent) ? agent : toolError('not_a_chat', said.notAChat)
  }
  return [
    {
      name: 'secret.ask',
      description:
        'Ask the person for a password, an API key, a token, a pairing code or another secret, with a private card in ' +
        'this chat. Never ask for one in a message, a surface or a question, because it would stay in the ' +
        'conversation. Do not ask when you already have access. The call returns at once, and the answer (saved or ' +
        'declined) reaches you as your next message: do other work or end your turn, and never poll. Say how it is ' +
        'used, one of two ways. Prefer `sites`: the https origins of a web API that BuildDog itself sends it to, when ' +
        'you call secret.fetch; you are never given it. Use `file: true` when a command needs it: you get the path of ' +
        'a private file, one for each field, to read inside the command, such as `sudo -S -p "" cmd < "$path"` or ' +
        '`KEY="$(cat "$path")" cmd`. Never print the file, copy its value into another file, or put its value in a ' +
        'message or a command’s text. Either way it lasts 24 hours at most. Give only `name` to see where an ask ' +
        'stands.',
      inputSchema: {
        type: 'object',
        properties: {
          name: {
            ...NAME_SCHEMA,
            description: 'Your own name for it, used once in this chat, such as "stripe-test-key".',
          },
          title: {
            type: 'string',
            maxLength: STUDIO_SECRET_LIMITS.titleChars,
            description: 'What you need, as the person knows it, such as "Stripe test key".',
          },
          reason: {
            type: 'string',
            maxLength: STUDIO_SECRET_LIMITS.reasonChars,
            description: 'What you will do with it, in one sentence. The card says where it goes by itself.',
          },
          url: { type: 'string', description: 'The https page where the person can make or find it.' },
          sites: {
            type: 'array',
            minItems: 1,
            maxItems: STUDIO_SECRET_LIMITS.sites,
            items: { type: 'string' },
            description: 'The https origins that it is sent to, such as "https://api.example.com".',
          },
          file: { type: 'boolean', description: 'True for a private file that your commands read.' },
          fields: {
            type: 'array',
            minItems: 1,
            maxItems: STUDIO_SECRET_LIMITS.fields,
            description: 'With `file`, more than one value, such as a user name and a password. Leave out for one.',
            items: {
              type: 'object',
              properties: {
                name: NAME_SCHEMA,
                label: { type: 'string', maxLength: STUDIO_SECRET_LIMITS.titleChars },
                hidden: { type: 'boolean', description: 'False for a value that is not secret, such as a user name.' },
                optional: { type: 'boolean' },
              },
              required: ['name', 'label'],
              additionalProperties: false,
            },
          },
        },
        required: ['name'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!('agentId' in chat)) return chat
        if (!isStudioSecretName(args.name)) return toolError('invalid_arguments', said.badName)
        if (Object.keys(args).length === 1) {
          const status = await deps.secrets.status(chat, args.name)
          return status ? answered(args.name, status) : toolError('not_found', said.noSuchAsk(args.name))
        }
        const draft = draftOf(args)
        if (typeof draft === 'string') return toolError('invalid_arguments', draft)
        const asked = await deps.secrets.ask(chat, draft)
        if (!asked.ok) return toolError(asked.code, asked.message)
        return toolSuccess({ ok: true, name: draft.name, state: 'waiting', said: said.asked })
      },
    },
    {
      name: 'secret.fetch',
      description:
        'Make a web request with a secret that the person saved for `sites` with secret.ask. BuildDog puts the secret ' +
        'where `placement` says and sends the request itself, only to the sites that the person saw. You get the ' +
        'status, the headers and the body, with the secret taken out. Redirects are refused, and so is an answer over ' +
        '256 KB: ask the service for a page at a time.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { ...NAME_SCHEMA, description: 'The name that you asked with.' },
          url: { type: 'string', description: 'The https address, without the secret.' },
          method: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] },
          headers: { type: 'object', additionalProperties: { type: 'string' } },
          body: { type: 'string' },
          placement: {
            type: 'object',
            description:
              'Where the secret goes: `{ "header": "Authorization", "scheme": "Bearer" }`, a header with no scheme ' +
              'such as `{ "header": "X-Api-Key" }`, or `{ "query": "api_key" }`.',
            properties: {
              header: { type: 'string' },
              scheme: { type: 'string', enum: ['Bearer', 'token', 'Basic', ''] },
              query: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        required: ['name', 'url', 'placement'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!('agentId' in chat)) return chat
        if (!isStudioSecretName(args.name)) return toolError('invalid_arguments', said.badName)
        if (typeof args.url !== 'string') return toolError('invalid_arguments', said.fetchNeedsUrl)
        const { method, headers, body, placement } = args
        try {
          const answer = await deps.secrets.fetch(chat, args.name, args.url, {
            method,
            headers,
            body,
            placement,
          } as ModuleSecretFetchInit)
          if (!answer.ok) return toolError(answer.code, answer.message)
          return toolSuccess({ ok: true, status: answer.status, headers: answer.headers, body: answer.body })
        } catch (error) {
          // A request whose shape is wrong: the sentence names the mistake, and never the secret.
          return toolError('invalid_arguments', error instanceof TypeError ? error.message : said.fetchFailed)
        }
      },
    },
  ]
}

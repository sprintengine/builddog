// What an MCP server asks the person in the middle of a tool call (MCP's
// elicitation), asked on the chat's question card whichever CLI relays it.
// The fields of a form are read as the forms of ACP agents are
// (acp-questions.ts): the two protocols describe a form in the same way.

import type { CreateElicitationRequest } from '@agentclientprotocol/sdk/unstable'
import { copy } from '../../shared/copy'
import type { ConversationQuestion } from '../../shared/conversation-runtime'
import { acpFormFields, answerAcpForm } from './acp-questions'

export type McpElicitation = {
  serverName: string
  message: string
  /** Absent means a form, as it does in the protocol. */
  mode?: string
  url?: string
  requestedSchema?: unknown
}

export type McpElicitationAnswer = {
  action: 'accept' | 'decline' | 'cancel'
  content?: Record<string, string | number | boolean | string[]>
}

/** Asks questions on the chat's card: the answers by each question's words, or null when it was dismissed. */
type Ask = (questions: ConversationQuestion[]) => Promise<Record<string, string> | null>

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** The form, with the older way of naming a choice's options (`enumNames`) written as the newer one. */
function formOf(request: McpElicitation): CreateElicitationRequest {
  const schema = record(request.requestedSchema)
  const properties = Object.entries(record(schema.properties)).map(([id, value]) => {
    const { enum: values, enumNames: names, ...field } = record(value)
    if (!Array.isArray(values)) return [id, value]
    if (!Array.isArray(names) || names.length !== values.length) return [id, value]
    return [id, { ...field, oneOf: values.map((entry, index) => ({ const: entry, title: names[index] })) }]
  })
  return {
    mode: 'form',
    message: request.message,
    requestedSchema: { ...schema, properties: Object.fromEntries(properties) },
  } as unknown as CreateElicitationRequest
}

/** The page that a server asks the person to open, or null for an address that is not one for a browser. */
function pageOf(url: string | undefined): string | null {
  if (!url || !URL.canParse(url)) return null
  const page = new URL(url)
  return page.protocol === 'https:' || page.protocol === 'http:' ? page.href : null
}

/**
 * Asks the person what the server wants to know. What the card cannot show is
 * answered `cancel`: `decline` would tell the server that the person said no.
 */
export async function answerMcpElicitation(request: McpElicitation, ask: Ask): Promise<McpElicitationAnswer> {
  const said = copy.server.mcpElicitation
  // Who asks is the person's to know: it is the server, and not the agent.
  const askNamed: Ask = (questions) =>
    ask(
      questions.map((question) => ({
        ...question,
        header: [request.serverName, question.header].filter(Boolean).join(' · '),
      })),
    )
  const choose = async (question: string, accept: string, decline: string): Promise<McpElicitationAnswer> => {
    const answers = await askNamed([
      { question, multiSelect: false, allowFreeText: false, options: [{ label: accept }, { label: decline }] },
    ])
    if (!answers) return { action: 'cancel' }
    return { action: answers[question] === accept ? 'accept' : 'decline' }
  }
  if (request.mode === 'url') {
    const page = pageOf(request.url)
    // The whole address is shown, and only the person opens it.
    return page
      ? choose([request.message.trim(), page].filter(Boolean).join('\n\n'), said.openedThePage, said.willNotOpenIt)
      : { action: 'cancel' }
  }
  if (request.mode !== undefined && request.mode !== 'form') return { action: 'cancel' }
  const schema = record(request.requestedSchema)
  // A form that asks for nothing is a question to say yes or no to.
  if (Object.keys(record(schema.properties)).length === 0)
    return request.message.trim() ? choose(request.message.trim(), said.yes, said.no) : { action: 'cancel' }
  const form = formOf(request)
  if (!acpFormFields(form)) return { action: 'cancel' }
  return (await answerAcpForm(form, askNamed)) as McpElicitationAnswer
}

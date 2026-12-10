import {
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
  type McpToolResult,
} from '../../shared/modules/mcp-tools'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import { CHAT_SEND_MAX_CHARS, CHAT_WAIT_MAX_MS, chatStateOf } from './conversation-chat-tools'
import { copy } from '../../shared/copy'

// `dog.message`: another agent asks Dog, the app's orchestrator, to do
// something, and hears his reply. It is `conversation.send`, `conversation.wait`
// and `conversation.read` on Dog's chat, in one call, so a send to him holds
// the caller to the same rules as a send to any chat: its permission ceiling,
// the extensions' prompt hooks, and the heading that says who sent it.
//
// Two guards keep Dog and his agents from pinging each other forever. An
// agent that Dog started, himself or through another agent, carries his mark
// on its record (`AgentStarter.viaDog`, passed down by `gatewayCallerStarter`),
// and is refused, as Dog himself is. And Dog takes one message at a time: a
// message while he is in a turn is refused, so a reply is never mixed up with
// another caller's.

/** How long a call waits for his reply by default. A client may give up on a long call first. */
export const DOG_MESSAGE_DEFAULT_WAIT_MS = 300_000

export type DogToolsDeps = {
  /** His chat, made the first time. */
  ensureChat: () => Promise<
    { ok: true; workspaceId: string; agentId: string } | { ok: false; code: string; message: string }
  >
  /** Whether the caller is Dog, or an agent that he started at any depth. */
  startedByDog: (context: McpConnectionContext | undefined) => boolean
  /** His chat's session, if it has one. */
  session: (chat: { workspaceId: string; agentId: string }) => ConversationSessionSummary | undefined
  /** The gateway's chat tools, which the call is made of. */
  chatTool: (name: 'conversation.send' | 'conversation.wait' | 'conversation.read') => McpToolRegistration | undefined
}

const structured = (result: McpToolResult): Record<string, unknown> => result.structuredContent ?? {}

export function createDogTools(deps: DogToolsDeps): McpToolRegistration[] {
  return [
    {
      name: 'dog.message',
      description:
        "Send Dog, the app's orchestrator, a message and wait for his reply. Dog can see and run the person's agents " +
        'and chats, so ask him to orchestrate: start agents, check on chats, report what is running. His chat is made ' +
        'the first time. Answers `reply` with his reply when his turn ends. When he is waiting on the person (an ' +
        'approval or a question) it answers `waitingOnPerson`; when he is still working after `timeoutMs` it answers ' +
        '`reply: null` with his chat, which conversation.wait and conversation.read take. Refused with "busy" while ' +
        'he is answering another message, and with "loop" for Dog himself and for any agent that he started.',
      inputSchema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: `The message, at most ${CHAT_SEND_MAX_CHARS} characters.` },
          timeoutMs: {
            type: 'integer',
            minimum: 0,
            maximum: CHAT_WAIT_MAX_MS,
            description: `How long to wait for his reply, ${DOG_MESSAGE_DEFAULT_WAIT_MS} by default.`,
          },
        },
        required: ['message'],
        additionalProperties: false,
      },
      handler: async (args, context) => {
        if (typeof args.message !== 'string' || !args.message.trim() || args.message.length > CHAT_SEND_MAX_CHARS)
          return toolError('invalid_arguments', copy.server.conversationChatTools.messageMustBe1To(CHAT_SEND_MAX_CHARS))
        const timeoutMs = args.timeoutMs === undefined ? DOG_MESSAGE_DEFAULT_WAIT_MS : args.timeoutMs
        if (
          typeof timeoutMs !== 'number' ||
          !Number.isInteger(timeoutMs) ||
          timeoutMs < 0 ||
          timeoutMs > CHAT_WAIT_MAX_MS
        )
          return toolError('invalid_arguments', copy.server.conversationChatTools.timeoutMsMustBe0To(CHAT_WAIT_MAX_MS))
        if (deps.startedByDog(context)) return toolError('loop', copy.main.automation.dogTools.startedByDog)
        const send = deps.chatTool('conversation.send')
        const wait = deps.chatTool('conversation.wait')
        const read = deps.chatTool('conversation.read')
        if (!send || !wait || !read)
          return toolError('unavailable', copy.server.conversationChatTools.thisProcessHasNoChats)
        const chat = await deps.ensureChat()
        if (!chat.ok) return toolError(chat.code, chat.message)
        const at = { workspaceId: chat.workspaceId, agentId: chat.agentId }
        const before = chatStateOf(deps.session(at))
        if (before.working || before.needsInput) return toolError('busy', copy.main.automation.dogTools.dogIsBusy)
        const sent = await send.handler({ ...at, message: args.message }, context)
        if (sent.isError) return sent
        const sentAt = structured(sent).sentAt
        const waited = await wait.handler(
          {
            ...at,
            until: ['finished', 'needs_input'],
            ...(typeof sentAt === 'number' ? { since: sentAt } : {}),
            timeoutMs,
          },
          context,
        )
        if (waited.isError) return waited
        const reached = structured(waited).reached
        if (reached === 'needs_input')
          return toolSuccess({ ok: true, ...at, reply: null, waitingOnPerson: true, state: structured(waited).state })
        if (reached !== 'finished')
          return toolSuccess({ ok: true, ...at, reply: null, sentAt, state: structured(waited).state })
        const page = await read.handler({ ...at, turns: 1 }, context)
        if (page.isError) return page
        const messages = structured(page).messages
        const last = Array.isArray(messages)
          ? [...(messages as Array<{ from?: unknown; text?: unknown }>)]
              .reverse()
              .find((entry) => entry.from === 'agent')
          : undefined
        return toolSuccess({ ok: true, ...at, reply: typeof last?.text === 'string' ? last.text : '' })
      },
    },
  ]
}

import type {
  ConversationEvent,
  ConversationMessageOrigin,
  ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import { conversationTurnOpen } from '../../shared/conversation/phase'
import { errorMessage } from '../../shared/errors'
import { usageLimitProviderOfConversation, type UsageLimitProvider } from '../../shared/usage-limits'
import { usageRateLimit } from '../../main/usage-limits/store'
import type { ProjectRoutineChats } from '../projects/project-routines'
import type { ConversationGatewayHost } from './conversation-host'

// How a project's routine reaches the project's chat (projects/project-routines.ts),
// wired to what the core holds. Kept apart from the core's composition so that
// it is tested as the core builds it.

/** The client that a routine is sent as, for the runtime's command receipts: a repeat after a restart is taken once. */
const PROJECT_ROUTINE_CLIENT_ID = 'studio-project-routine'

/** How the chat records it: Studio's, about a routine, whose name is in the words. */
export const ROUTINE_ORIGIN: ConversationMessageOrigin = { kind: 'studio', reason: 'routine' }

export type StudioProjectRoutineChatsDeps = {
  conversations: {
    listSessions(chat: {
      workspaceId: string
      agentId: string
    }): { ok: true; sessions: ConversationSessionSummary[] } | { ok: false }
    onEvent(listener: (event: ConversationEvent) => void): () => void
  }
  /** Whether something that the person wrote waits for the chat. */
  messageWaiting(workspaceId: string): boolean
  createHost: (options: {
    origin: ConversationMessageOrigin
  }) => Pick<ConversationGatewayHost, 'resolveKey' | 'command'>
  /** Whether a provider's plan is used up now; the app's one store unless a test hands its own. */
  limited?: (provider: UsageLimitProvider) => boolean
}

export function studioProjectRoutineChats(deps: StudioProjectRoutineChatsDeps): ProjectRoutineChats {
  const limited = deps.limited ?? ((provider) => usageRateLimit(provider, Date.now()).limited)
  let host: ReturnType<StudioProjectRoutineChatsDeps['createHost']> | null = null
  return {
    busy(chat) {
      if (deps.messageWaiting(chat.workspaceId)) return true
      const listed = deps.conversations.listSessions(chat)
      return (listed.ok ? listed.sessions : []).some((session) => {
        const provider = usageLimitProviderOfConversation(session.providerId)
        // A question that the agent did not wait for is still the person's to answer first.
        return (
          conversationTurnOpen(session) ||
          session.phase === 'waiting_for_input' ||
          (provider !== null && limited(provider))
        )
      })
    },
    // The send is answered when its turn ends. The routine's work is done once
    // the chat has the message, which its `user_message` says.
    send(chat, message, commandId) {
      host ??= deps.createHost({ origin: ROUTINE_ORIGIN })
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      // not-copy: a chat on record has a folder, and this is said only where the record was damaged.
      if (!key) return Promise.resolve({ ok: false, message: 'The chat has no folder on this machine' })
      const sending = host.command(key, PROJECT_ROUTINE_CLIENT_ID, commandId, { kind: 'send', message })
      return new Promise((resolve) => {
        const stop = deps.conversations.onEvent((event) => {
          if (event.type === 'user_message' && event.payload?.commandId === commandId) settle({ ok: true })
        })
        const settle = (answer: Awaited<ReturnType<ProjectRoutineChats['send']>>) => {
          stop()
          resolve(answer)
        }
        sending.then(
          (answer) =>
            settle(
              answer.ok
                ? { ok: true }
                : { ok: false, ...(answer.code ? { code: answer.code } : {}), message: answer.message ?? '' },
            ),
          (error: unknown) => settle({ ok: false, message: errorMessage(error) }),
        )
      })
    },
  }
}

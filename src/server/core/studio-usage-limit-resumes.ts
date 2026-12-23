import type {
  ConversationEvent,
  ConversationMessageOrigin,
  ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import { usageLimitKindOf } from '../../shared/usage-limit-resume'
import type { UsageLimitHit, UsageLimitProvider, UsageLimitsState } from '../../shared/usage-limits'
import { isSettledWorkspace } from '../../shared/workspace-lifecycle'
import type { AgentState } from '../../shared/agent-state'
import type { ConversationGatewayHost, ConversationUsageLimits } from './conversation-host'
import {
  createUsageLimitResumer,
  type UsageLimitResumer,
  type UsageLimitResumeStorage,
} from '../../main/usage-limits/resume'
import {
  onUsageLimitHit,
  usageLimitsStore,
  usageRateLimit,
  type UsageRateLimitAnswer,
} from '../../main/usage-limits/store'
import { copy } from '../../shared/copy'

// The Studio core's resumes after a usage limit (main/usage-limits/resume.ts),
// wired to what the core holds: the limit hits and windows of this process's
// store, its chats and their events, the registry's records, and a
// conversation host whose sends are Studio's own. Kept apart from the core's
// composition so the wiring is tested as the core builds it.

/** The client a resume after a usage limit is sent as, for the runtime's command receipts. */
export const STUDIO_RESUME_CLIENT_ID = 'studio-usage-limit-resume'

/** How a chat records a resume: Studio's, sent because its usage limit reset. */
export const USAGE_RESUME_ORIGIN: ConversationMessageOrigin = { kind: 'studio', reason: 'usage-resume' }

export type StudioUsageLimitResumesDeps = {
  dataDir: string
  conversations: {
    listSessions(): { ok: true; sessions: ConversationSessionSummary[] } | { ok: false; message?: string }
    onEvent(listener: (event: ConversationEvent) => void): () => void
  }
  /** A workspace's record: whether it is settled, and the agents (chats) it holds. */
  workspaceRecord: (workspaceId: string) => {
    settledAt?: number | null
    agents: Record<string, Pick<AgentState, 'subagentOf' | 'subagentRound' | 'conversation'> | undefined>
  } | null
  /**
   * A sub-agent that the app runs is about to be resumed: start its next round
   * and let its parent hear that round's end (studio-core.ts). Answers when
   * the round started, or null when none could start.
   */
  beforeSubagentResume?: (chat: { workspaceId: string; agentId: string }, task: string) => number | null
  /** How the send of a sub-agent's resume went: sent, or refused with why. */
  afterSubagentResume?: (
    chat: { workspaceId: string; agentId: string },
    result: { ok: boolean; message?: string },
  ) => void
  /** When someone last asked a session to stop (the conversation runtime's `stopAskedAt`). */
  stopAskedAt?: (sessionId: string) => number | undefined
  /** A conversation host whose sends carry `origin` and stamp no one's message clock. */
  createHost: (options: {
    origin: ConversationMessageOrigin
  }) => Pick<ConversationGatewayHost, 'resolveKey' | 'command'>
  /** The usage limits; the app's one store unless a test hands its own. */
  usage?: {
    onLimitHit: (listener: (hit: UsageLimitHit) => void) => () => void
    rateLimit: (provider: UsageLimitProvider, now: number) => UsageRateLimitAnswer
    state: () => UsageLimitsState
  }
  /** Where the resumes are kept: the data folder's database (`createSnapshotStorage`). */
  storage: UsageLimitResumeStorage
  now?: () => number
  log?: (message: string) => void
}

export function createStudioUsageLimitResumes(deps: StudioUsageLimitResumesDeps): UsageLimitResumer {
  const usage = deps.usage ?? {
    onLimitHit: onUsageLimitHit,
    rateLimit: (provider: UsageLimitProvider, now: number) => usageRateLimit(provider, now),
    state: () => usageLimitsStore().state(),
  }
  let host: ReturnType<StudioUsageLimitResumesDeps['createHost']> | null = null
  return createUsageLimitResumer({
    storage: deps.storage,
    onLimitHit: usage.onLimitHit,
    rateLimit: usage.rateLimit,
    limitKind: (provider, windowId) => {
      if (!windowId) return null
      const window = usage
        .state()
        .snapshots.find((snapshot) => snapshot.provider === provider)
        ?.windows.find((candidate) => candidate.id === windowId)
      return usageLimitKindOf(windowId, window?.durationMs)
    },
    listSessions: () => {
      const listed = deps.conversations.listSessions()
      return listed.ok ? listed.sessions : []
    },
    onConversationEvent: (listener) => deps.conversations.onEvent(listener),
    // Whether the chat is still there and awake. When the person last wrote to
    // it is read off its own sessions by the resumer: the record's clock is
    // the workspace's, which another chat in it moves.
    chat: ({ workspaceId, agentId }) => {
      const record = deps.workspaceRecord(workspaceId)
      if (!record || !Object.hasOwn(record.agents, agentId)) return null
      const agent = record.agents[agentId]
      return {
        settled: isSettledWorkspace(record),
        ...(agent?.subagentOf ? { subagentOf: agent.subagentOf.agentId } : {}),
        ...(agent?.subagentOf && agent.subagentRound ? { roundStartedAt: agent.subagentRound.startedAt } : {}),
        ...(agent?.conversation?.providerId ? { providerId: agent.conversation.providerId } : {}),
      }
    },
    ...(deps.beforeSubagentResume ? { beforeSubagentResume: deps.beforeSubagentResume } : {}),
    ...(deps.afterSubagentResume ? { afterSubagentResume: deps.afterSubagentResume } : {}),
    ...(deps.stopAskedAt ? { stopAskedAt: deps.stopAskedAt } : {}),
    // Through the same send a paired device's goes, which resumes a chat with
    // no live session from its record, marked as Studio's.
    send: async (chat, message, commandId) => {
      host ??= deps.createHost({ origin: USAGE_RESUME_ORIGIN })
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      if (!key) return { ok: false, message: copy.server.core.studioUsageLimitResumes.theChatHasNoFolder }
      return host.command(key, STUDIO_RESUME_CLIENT_ID, commandId, { kind: 'send', message })
    },
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.log ? { log: deps.log } : {}),
  })
}

/**
 * The usage limits as the conversation host says them to a paired machine
 * following one of this machine's chats: every plan's windows as this
 * process's store holds them, and the chat's notice from the resumes, which
 * that machine acts on as this machine's own tray row does. Read through
 * `resumes` at each call, since the hosts are made before it is.
 */
export function studioConversationUsageLimits(
  resumes: () => UsageLimitResumer,
  usage: Pick<ReturnType<typeof usageLimitsStore>, 'state' | 'onChanged'> = usageLimitsStore(),
  /** Reads the limits again where the last reading is old. */
  refresh: () => void = () => {},
): ConversationUsageLimits {
  return {
    list(chat) {
      const state = resumes().state()
      const notice =
        state.notices.find((entry) => entry.workspaceId === chat.workspaceId && entry.agentId === chat.agentId) ?? null
      return {
        notice: notice
          ? {
              ...(notice.reason === 'restart' ? { reason: 'restart' as const } : {}),
              provider: notice.provider,
              limit: notice.limit,
              resetsAt: notice.resetsAt,
              hitAt: notice.hitAt,
              resumeAt: notice.resumeAt,
              ...(notice.failure !== undefined ? { failure: notice.failure } : {}),
            }
          : null,
        autoResume: state.autoResume,
        // What the strip and its list draw: never billing, which only says
        // whether a plan is shown at all, and the store shows a subscription's alone.
        limits: usage.state().snapshots.map(({ billing: _billing, ...snapshot }) => snapshot),
      }
    },
    update(chat, action, always) {
      const chatKey = { workspaceId: chat.workspaceId, agentId: chat.agentId }
      if (always) resumes().update({ kind: 'auto', enabled: true })
      resumes().update({ kind: action, ...chatKey })
      return { ok: true }
    },
    // Listened to only while a device has the chat open, which is when an old reading matters.
    onChanged(listener) {
      refresh()
      const stops = [resumes().onChanged(() => listener()), usage.onChanged(() => listener())]
      return () => {
        for (const stop of stops) stop()
      }
    },
  }
}

import { useCallback, useMemo, useState, type JSX } from 'react'
import type { AgentFailure } from '../../../../../../packages/conversation-protocol/src/failure'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { ConversationApprovalDecision } from '../../../../../shared/conversation-runtime'
import {
  subagentEnded,
  subagentFailureOf,
  subagentLiveStatusOf,
  type SubagentStatus,
} from '../../../../../shared/conversation/subagentStatus'
import type {
  ConversationSubagentPlace,
  ConversationWirePullRequest,
} from '../../../../../../packages/conversation-protocol/src/public'
import type { MeshSubagent } from '../../../../../shared/tailnet-mesh'
import { useConversationSessions, type ConversationSessionEntry } from '../../../hooks/conversationSessionsStore'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { AgentCli } from '../../../../../shared/workspace'
import { useConversationTransport } from './conversationTransport'
import { LiveElapsed } from './liveElapsed'
import { useThreadsElsewhere } from './projectThreads'
import { formatStepDuration } from './stepDuration'
import { formatResumeClock } from './usageLimitResume'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'

// The sub-agents Studio started for a chat, as anything beside that chat reads
// them. A sub-agent is a chat of its own that belongs to this one
// (subagent-tools.ts), so its row reads from its record and its session. A chat
// on a paired machine has no record here: that machine reads them for it and
// names them (`conversation-subagents`), and each is followed as a chat over
// there.

export type StudioSubagent = {
  id: string
  name: string
  cli: AgentCli | null
  readOnly: boolean
  status: SubagentStatus
  task: string
  startedAt: number
  endedAt: number | null
  error: string | null
  /** What kind of failure `error` is, where its CLI said (`subagentFailureOf`). */
  failure?: AgentFailure
  /** What it runs on. */
  providerId?: string
  /** The session its answers go to, for one a machine named; one here is found among this window's. */
  sessionId?: string
  /** When the turn a person's follow-up started began, for one working again after it ended. */
  workingSince?: number
  /**
   * Which task its parent has it on, from the second (`subagent.resume`), and
   * when that one was sent: its status and end are that round's.
   */
  round?: { n: number; startedAt: number }
  /** When Studio resumes it, for one that a usage limit stopped. */
  resumeAt?: number
  /** Where its chat is, for a project's thread on another machine than the project: no record here is it. */
  elsewhere?: ConversationSubagentPlace
  /** What it waits on the person for, in its own words, where its machine said. */
  waitingFor?: string
  /** What it opened, newest first, where its machine named it. Absent for one that this window keeps a record of. */
  pullRequests?: readonly ConversationWirePullRequest[]
}

/** A sub-agent's current session: a follow-up to a rested one starts a new one, so it may have several. */
export function latestSessionOf(
  sessions: readonly ConversationSessionEntry[],
  workspaceId: string,
  agentId: string,
): ConversationSessionEntry | undefined {
  return sessions
    .filter((session) => session.workspaceId === workspaceId && session.agentId === agentId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
}

/**
 * Every sub-agent of this chat, in the order they were started: those that this
 * window keeps a record of, and a project's threads on other machines.
 */
export function useStudioSubagents(workspaceId: string, agentId: string): StudioSubagent[] {
  const agents = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId)?.agents)
  const sessions = useConversationSessions()
  const elsewhere = useThreadsElsewhere(workspaceId, agentId)
  return useMemo(() => {
    const list = studioSubagentsOf(elsewhere)
    for (const [id, agent] of Object.entries(agents ?? {})) {
      if (agent.subagentOf?.agentId !== agentId) continue
      const summary = latestSessionOf(sessions, workspaceId, id)
      const failure = subagentFailureOf(agent, summary)
      const providerId = agent.conversation?.providerId
      list.push({
        id,
        name: agent.name,
        cli: cliForConversationProvider(providerId) as AgentCli | null,
        readOnly: agent.subagentReadOnly === true,
        status: subagentLiveStatusOf(agent, summary),
        task: agent.subagentOf.task ?? '',
        startedAt: agent.subagentOf.startedAt,
        endedAt: agent.subagentEnd?.at ?? null,
        error: agent.subagentEnd?.error ?? null,
        ...(failure ? { failure } : {}),
        ...(providerId ? { providerId } : {}),
        ...(summary?.turnStartedAt !== undefined ? { workingSince: summary.turnStartedAt } : {}),
        ...(agent.subagentEnd?.resumeAt !== undefined ? { resumeAt: agent.subagentEnd.resumeAt } : {}),
        ...(agent.subagentRound && agent.subagentRound.n > 1
          ? { round: { n: agent.subagentRound.n, startedAt: agent.subagentRound.startedAt } }
          : {}),
      })
    }
    return list.sort((a, b) => a.startedAt - b.startedAt)
  }, [agents, agentId, sessions, workspaceId, elsewhere])
}

/**
 * The sub-agents a paired machine named for one of its chats, as this tab draws
 * them. That machine read them as a chat of its own there reads them, so a row
 * says here what it says there. The remote answer ignores the session id, which
 * is the pane's own stand-in for one at rest, as a remote chat's is.
 */
export function studioSubagentsOf(named: readonly MeshSubagent[]): StudioSubagent[] {
  return named.map((subagent) => ({
    id: subagent.agentId,
    name: subagent.title,
    cli: cliForConversationProvider(subagent.providerId) as AgentCli | null,
    readOnly: subagent.readOnly,
    status: subagent.status,
    task: subagent.task,
    startedAt: subagent.startedAt,
    endedAt: subagent.endedAt ?? null,
    error: subagent.error ?? null,
    ...(subagent.failure ? { failure: subagent.failure } : {}),
    providerId: subagent.providerId,
    sessionId: subagent.sessionId ?? `remote:${subagent.agentId}`,
    ...(subagent.round !== undefined && subagent.roundStartedAt !== undefined
      ? { round: { n: subagent.round, startedAt: subagent.roundStartedAt } }
      : {}),
    ...(subagent.resumeAt !== undefined ? { resumeAt: subagent.resumeAt } : {}),
    ...(subagent.elsewhere ? { elsewhere: subagent.elsewhere } : {}),
    ...(subagent.waitingFor ? { waitingFor: subagent.waitingFor } : {}),
    pullRequests: subagent.pullRequests ?? [],
  }))
}

/** How it is doing, in words: working and for how long, waiting on the person, or how it ended. */
export function SubagentStatusWords({ subagent }: { subagent: StudioSubagent }): JSX.Element {
  const { status, endedAt, workingSince, round } = subagent
  // A resumed one is timed from its round, and says which round it is on.
  const startedAt = round?.startedAt ?? subagent.startedAt
  const lead = round ? `${copy.panels.agentChat.chatSubagents.round(round.n)} · ` : ''
  if (status === 'needs_input')
    return (
      <span className="text-[color:var(--tone-warn)]">
        {lead}
        {copy.panels.agentChat.chatSubagents.waitingOnYou}
      </span>
    )
  if (status === 'queued')
    return (
      <span>
        {lead}
        {copy.panels.agentChat.chatSubagents.waitsForItsTurn}
      </span>
    )
  if (!subagentEnded(status)) {
    // A task that ended and is working again has no clock of its task's to
    // count; its follow-up has one where its session here says so.
    const since = endedAt === null ? startedAt : workingSince
    return (
      <span className="text-[color:var(--accent-primary)]">
        {lead}
        {copy.panels.agentChat.chatSubagents.working}
        {since !== undefined ? ' · ' : ''}
        {since !== undefined ? <LiveElapsed startedAt={since} /> : null}
      </span>
    )
  }
  const took = endedAt === null ? undefined : formatStepDuration(Math.max(0, endedAt - startedAt))
  // A usage limit stopped it, and Studio resumes it when the limit resets.
  if (subagent.resumeAt !== undefined && status !== 'completed')
    return (
      <span className="text-[color:var(--tone-warn)]">
        {lead}
        {copy.panels.agentChat.chatSubagents.waitsForLimit(formatResumeClock(subagent.resumeAt, Date.now()))}
      </span>
    )
  if (status === 'failed' && subagent.failure?.kind === 'auth_expired')
    return (
      <span className="text-[color:var(--tone-warn)]">
        {lead}
        {copy.panels.agentChat.chatSubagents.notSignedIn}
      </span>
    )
  if (status === 'failed')
    return (
      <span className="text-[color:var(--tone-error)]">
        {lead}
        {took ? copy.panels.agentChat.chatSubagents.failedAfter(took) : copy.panels.agentChat.chatSubagents.failed}
      </span>
    )
  if (status === 'stopped')
    return (
      <span>
        {lead}
        {took ? copy.panels.agentChat.chatSubagents.stoppedAfter(took) : copy.panels.agentChat.chatSubagents.stopped}
      </span>
    )
  return (
    <span>
      {lead}
      {took ? copy.panels.agentChat.chatSubagents.doneIn(took) : copy.panels.agentChat.chatSubagents.done}
    </span>
  )
}

/**
 * Answering what a subagent asks: a request of the chat `sessionId` names, with
 * the refusal in words where it did not go.
 */
export function useAnswerSubagentRequest(sessionId: string | undefined): {
  responding: boolean
  refusal: string | null
  respond(
    requestId: string,
    approved: boolean,
    answers?: Record<string, string>,
    decision?: ConversationApprovalDecision,
  ): Promise<boolean>
} {
  const transport = useConversationTransport()
  const [responding, setResponding] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const respond = useCallback(
    async (
      requestId: string,
      approved: boolean,
      answers?: Record<string, string>,
      decision?: ConversationApprovalDecision,
    ) => {
      if (!sessionId) return false
      setResponding(true)
      setRefusal(null)
      try {
        const result = await transport.respond({
          sessionId,
          requestId,
          approved,
          ...(answers ? { answers } : {}),
          ...(decision ? { decision } : {}),
        })
        if (!result.ok) setRefusal(result.message)
        return result.ok
      } catch (error) {
        setRefusal(errorMessage(error, copy.panels.agentChat.chatSubagents.couldNotRecordTheAnswer))
        return false
      } finally {
        setResponding(false)
      }
    },
    [sessionId, transport],
  )
  return { responding, refusal, respond }
}

import { memo, useDeferredValue, useEffect, useMemo, type JSX } from 'react'

import { useConversationSessions } from '../../../hooks/conversationSessionsStore'
import { InlineNotice } from '../../ui'
import {
  latestSessionOf,
  studioSubagentsOf,
  useAnswerSubagentRequest,
  useStudioSubagents,
  type StudioSubagent,
} from './chatSubagents'
import { useChatSource, type ChatSource } from './chatSource'
import { projectConversation, type TranscriptEntry } from './conversationProjection'
import { ConversationTransportProvider, useConversationTransport } from './conversationTransport'
import { askedInTranscript, ConversationPendingDock, TranscriptQuestions } from './pendingDock'
import { SubagentAsker } from './subagentAnswerRow'
import { SubagentIcon } from './subagentIcon'
import { useRemoteChat } from './remoteChatRegistry'
import { useConversationSession } from './useConversationSession'
import { copy } from '../../../../../shared/copy'

// What a sub-agent Studio started is waiting on the person for, shown in its
// parent's chat: a question at the end of the conversation, as the chat's own
// questions are, and an approval above the box, as its own approvals are. A sub-agent is a chat of its own, so its parent's transcript
// holds none of it, and a person working in the parent would otherwise not meet
// it until going in. An agent the chat's CLI spawned needs none of this: what
// one asks arrives in the chat's own session and its own dock. It is answered
// through the sub-agent's own session, on whichever machine that runs.

type Placement = {
  /** The end of the conversation, for questions; or the tray above the box, for the rest. */
  placement: 'transcript' | 'tray'
  /** Whether the end of the conversation, where a question arrives, is on screen. */
  inSight?: () => boolean
  /** Told as a sub-agent starts and stops waiting here, for what the chat draws around it. */
  onAsking?: (subagentId: string, asking: boolean) => void
}

function ChildRequests({
  workspaceId,
  subagent,
  source,
  placement,
  inSight,
  onAsking,
}: Placement & {
  workspaceId: string
  subagent: StudioSubagent
  source: ChatSource
}): JSX.Element | null {
  const session = useConversationSession(source.root, workspaceId, subagent.id, { active: true })
  const events = useDeferredValue(session.events)
  const { entries } = useMemo(() => projectConversation(events), [events])
  const pending = useMemo(
    () =>
      entries.filter(
        (entry): entry is Extract<TranscriptEntry, { kind: 'approval' }> =>
          entry.kind === 'approval' &&
          entry.status === 'pending' &&
          askedInTranscript(entry) === (placement === 'transcript'),
      ),
    [entries, placement],
  )
  const localSession = latestSessionOf(useConversationSessions(), workspaceId, subagent.id)
  const { responding, refusal, respond } = useAnswerSubagentRequest(subagent.sessionId ?? localSession?.sessionId)
  const { operate } = useConversationTransport().capabilities
  const asking = pending.length > 0
  useEffect(() => {
    if (!asking) return
    onAsking?.(subagent.id, true)
    return () => onAsking?.(subagent.id, false)
  }, [asking, onAsking, subagent.id])
  if (!asking) return null
  const refused = refusal ? (
    <InlineNotice
      noAction="control-beside"
      tone="error"
      title={copy.panels.agentChat.subagentRequests.theAnswerDidNotGo}
      detail={refusal}
      className="mt-2"
    />
  ) : null
  // A pairing that may only follow sees what is asked, and cannot answer.
  const busy = responding || !operate
  if (placement === 'transcript')
    return (
      <div data-subagent-request={subagent.id} className="mb-3 flex flex-col gap-1.5">
        <SubagentAsker subagentId={subagent.id} name={subagent.name} cli={subagent.cli ?? undefined} />
        <TranscriptQuestions
          chat={`${workspaceId}:${subagent.id}`}
          pendingApprovals={pending}
          onApprove={respond}
          busy={busy}
          {...(inSight ? { inSight } : {})}
        />
        {refused}
      </div>
    )
  return (
    <div data-subagent-request={subagent.id} className="mb-2">
      <p className="mb-1 flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
        <SubagentIcon cli={subagent.cli} />
        <span className="min-w-0 truncate">
          {subagent.name}
          {copy.panels.agentChat.subagentRequests.isAsking}
        </span>
      </p>
      <ConversationPendingDock
        chat={`${workspaceId}:${subagent.id}`}
        pendingApprovals={pending}
        onApprove={respond}
        busy={busy}
      />
      {refused}
    </div>
  )
}

function WaitingChild({
  workspaceId,
  subagent,
  ...place
}: Placement & {
  workspaceId: string
  subagent: StudioSubagent
}): JSX.Element | null {
  const source = useChatSource(workspaceId, subagent.id)
  if (!source) return null
  const child = <ChildRequests workspaceId={workspaceId} subagent={subagent} source={source} {...place} />
  return source.transport ? (
    <ConversationTransportProvider value={source.transport}>{child}</ConversationTransportProvider>
  ) : (
    child
  )
}

/**
 * Every sub-agent of this chat that is waiting on the person, each with what it
 * asks. Memoized: the chat redraws on every keystroke, and has nothing to say here.
 */
export const SubagentRequests = memo(function SubagentRequests({
  workspaceId,
  agentId,
  ...place
}: Placement & {
  workspaceId: string
  agentId: string
}): JSX.Element {
  const here = useStudioSubagents(workspaceId, agentId)
  const remote = useRemoteChat(workspaceId, agentId)
  const named = remote?.agentId === agentId ? remote.subagents : undefined
  const subagents = useMemo(() => (named ? studioSubagentsOf(named) : here), [named, here])
  return (
    <>
      {subagents
        .filter((subagent) => subagent.status === 'needs_input')
        .map((subagent) => (
          <WaitingChild key={subagent.id} workspaceId={workspaceId} subagent={subagent} {...place} />
        ))}
    </>
  )
})

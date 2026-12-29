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
import { useChatSource, useReadOnlyWhileCopyShown } from './chatSource'
import { projectConversation, type TranscriptEntry } from './conversationProjection'
import { ConversationTransportProvider, useConversationTransport } from './conversationTransport'
import { askedInTranscript, ConversationPendingDock, TranscriptQuestions } from './pendingDock'
import { SubagentAsker } from './subagentAnswerRow'
import { SubagentIcon } from './subagentIcon'
import { useRemoteChat } from './remoteChatRegistry'
import { placedRoot, placedTransport, useChatOfPlace, useKeepPlaceAwake } from './threadPlaces'
import { useConversationSession } from './useConversationSession'
import { useEnvironmentAway } from '../../../hooks/useEnvironmentReach'
import { useLasting } from '../../../hooks/useLasting'
import type { ConversationSubagentPlace } from '../../../../../../packages/conversation-protocol/src/public'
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
  root,
  placement,
  inSight,
  onAsking,
}: Placement & {
  workspaceId: string
  subagent: StudioSubagent
  /** What its session is keyed by. */
  root: string
}): JSX.Element | null {
  const session = useConversationSession(root, workspaceId, subagent.id, { active: true })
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
        <SubagentAsker
          subagentId={subagent.id}
          name={subagent.name}
          cli={subagent.cli ?? undefined}
          machine={subagent.elsewhere?.machine}
        />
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
          {subagent.elsewhere
            ? ` ${copy.panels.agentChat.subagentRequests.onMachine(subagent.elsewhere.machine)}`
            : null}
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
  const child = <ChildRequests workspaceId={workspaceId} subagent={subagent} root={source.root} {...place} />
  return source.transport ? (
    <ConversationTransportProvider value={source.transport}>{child}</ConversationTransportProvider>
  ) : (
    child
  )
}

/**
 * One that waits on another machine than the project it is a thread of. It is
 * asked and answered over this window's own way to that machine, through the
 * thread's view where that is drawn. Where there is no way, or the machine is
 * away, the question's own words stand in the chat, and where to answer it.
 */
function WaitingElsewhere({
  workspaceId,
  subagent,
  elsewhere,
  ...place
}: Placement & {
  workspaceId: string
  subagent: StudioSubagent
  elsewhere: ConversationSubagentPlace
}): JSX.Element | null {
  const chat = useChatOfPlace(elsewhere)
  useKeepPlaceAwake(chat)
  const away = useEnvironmentAway(chat?.environment.route ?? null, chat?.environment.name ?? null)
  const open = useRemoteChat(workspaceId, subagent.id)
  const live = open?.transport ?? (chat ? placedTransport(chat, subagent.id) : null)
  const transport = useReadOnlyWhileCopyShown(live)
  // A connection that drops comes back in a second or two, mostly.
  const outOfReach = useLasting(away) || !chat || !transport
  if (outOfReach)
    return place.placement === 'transcript' ? (
      <AskedOutOfReach subagent={subagent} machine={elsewhere.machine} onAsking={place.onAsking} />
    ) : null
  return (
    <ConversationTransportProvider value={transport}>
      <ChildRequests
        workspaceId={workspaceId}
        subagent={subagent}
        root={open?.binding.sessionRoot ?? placedRoot(chat, subagent.id)}
        {...place}
      />
    </ConversationTransportProvider>
  )
}

/** What a thread asks on a machine that this window can't reach: its words, and where to answer. */
function AskedOutOfReach({
  subagent,
  machine,
  onAsking,
}: {
  subagent: StudioSubagent
  machine: string
  onAsking: Placement['onAsking']
}): JSX.Element {
  const { id } = subagent
  useEffect(() => {
    onAsking?.(id, true)
    return () => onAsking?.(id, false)
  }, [onAsking, id])
  return (
    <div data-subagent-request={id} className="mb-3 flex flex-col gap-1.5">
      <SubagentAsker subagentId={id} name={subagent.name} cli={subagent.cli ?? undefined} machine={machine} />
      <InlineNotice
        noAction="nothing-helps"
        tone="warn"
        title={subagent.waitingFor ?? copy.projects.threads.needsYou}
        hint={copy.projects.thread.answerItThere(machine)}
      />
    </div>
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
        .map((subagent) =>
          subagent.elsewhere ? (
            <WaitingElsewhere
              key={subagent.id}
              workspaceId={workspaceId}
              subagent={subagent}
              elsewhere={subagent.elsewhere}
              {...place}
            />
          ) : (
            <WaitingChild key={subagent.id} workspaceId={workspaceId} subagent={subagent} {...place} />
          ),
        )}
    </>
  )
})

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { conversationSummaryPhase } from '../../../../../shared/conversation/phase'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { Workspace, WorkspaceId } from '../../../../../shared/workspace'
import type { Activity } from './rowStyle'
import {
  deriveUnseenCompletions,
  isHookSettledSession,
  keepUnvisitedCompletions,
  visitClockCompletions,
} from './rowTerminals'
import type { TerminalRecency } from './WorkspaceRow'

const NO_CONVERSATIONS: readonly ConversationSessionSummary[] = []

/** When an agent in the chat last finished a turn, as far as this window knows; null when none has. */
export function latestFinishOf(
  workspace: Pick<Workspace, 'lastTurnEndedAt'>,
  sessions: readonly ConversationSessionSummary[],
): number | null {
  let latest = typeof workspace.lastTurnEndedAt === 'number' ? workspace.lastTurnEndedAt : null
  for (const session of sessions)
    if (typeof session.lastTurnEndedAt === 'number' && session.lastTurnEndedAt > (latest ?? -1))
      latest = session.lastTurnEndedAt
  return latest
}

/**
 * When each of these chats was last looked at, read live: the sidebar's own
 * rows are not drawn again for a visit, so their clocks can be one behind.
 * Only these chats' clocks are watched, so a visit to any other redraws nothing.
 */
function useLiveVisits(ids: ReadonlySet<string>): ReadonlyMap<string, number> {
  const visits = useWorkspaceStore((state) => {
    if (ids.size === 0) return ''
    let said = ''
    for (const workspace of state.workspaces) {
      if (ids.has(workspace.id) && typeof workspace.lastVisitedAt === 'number')
        said += `${workspace.id}=${workspace.lastVisitedAt};`
    }
    return said
  })
  return useMemo(() => {
    const at = new Map<string, number>()
    for (const pair of visits.split(';')) {
      const split = pair.lastIndexOf('=')
      if (split > 0) at.set(pair.slice(0, split), Number(pair.slice(split + 1)))
    }
    return at
  }, [visits])
}

/** The chats that finished while nobody was looking: the rows drawn green. */
export function useUnseenDone({
  workspaces,
  activityByWorkspaceId,
  terminalRecencyByWorkspaceId,
  terminalSessions,
  conversationSessions,
  conversationsByWorkspaceId,
  onScreenWorkspaceId,
}: {
  workspaces: readonly Workspace[]
  activityByWorkspaceId: Record<WorkspaceId, Activity>
  terminalRecencyByWorkspaceId: Record<WorkspaceId, TerminalRecency>
  terminalSessions: readonly TerminalSessionSnapshot[]
  conversationSessions: readonly ConversationSessionSummary[]
  conversationsByWorkspaceId: ReadonlyMap<string, readonly ConversationSessionSummary[]>
  /** The chat a person can see now, whose finish is not unseen; null while something covers it. */
  onScreenWorkspaceId: WorkspaceId | null
}): ReadonlySet<string> {
  // The unseen-completion mark (the green row, `doneRowClass`), from two
  // readings. The durable one is the visit clock (`visitClockCompletions`,
  // below): a finish newer than anyone's last look, which a reload keeps and a
  // paired machine's row for the same chat reads alike. These are the ones
  // this window watched happen: a turn's end seen on the same
  // hook-authoritative clock the working counter uses, which also marks a
  // chat whose visits were never recorded. Nothing here reads a pane. A ref
  // carries the previous clocks so the effect compares, not re-renders.
  const [observedDoneIds, setObservedDoneIds] = useState<Set<string>>(() => new Set())
  const workingSinceRef = useRef<Record<string, number | null>>({})
  useEffect(() => {
    const workingSinceNow: Record<string, number | null> = {}
    for (const [id, recency] of Object.entries(terminalRecencyByWorkspaceId)) {
      workingSinceNow[id] = recency.workingSince
    }
    const settledWorkspaceIds = new Set<string>()
    for (const session of terminalSessions) {
      if (session.workspaceId && isHookSettledSession(session)) settledWorkspaceIds.add(session.workspaceId)
    }
    for (const session of conversationSessions) {
      if (
        conversationSummaryPhase(session) === 'completed' ||
        (session.status === 'ready' && session.lastAssistantText)
      ) {
        settledWorkspaceIds.add(session.workspaceId)
      }
    }
    const before = workingSinceRef.current
    workingSinceRef.current = workingSinceNow
    setObservedDoneIds((previous) => {
      const next = deriveUnseenCompletions({
        previous,
        workingSinceBefore: before,
        workingSinceNow,
        settledWorkspaceIds,
        activeWorkspaceId: onScreenWorkspaceId,
      })
      if (next.size === previous.size && [...next].every((id) => previous.has(id))) return previous
      return next
    })
  }, [terminalRecencyByWorkspaceId, terminalSessions, conversationSessions, onScreenWorkspaceId])
  // …and read somewhere else. A chat read on the phone, or in a desktop
  // following it, has had its finish seen, and its `lastVisitedAt` moves past
  // the moment this window put the mark up; the mark comes down here too
  // (`keepUnvisitedCompletions`). When each mark went up is kept beside the
  // set, and the store is watched only for the marked chats' visit clocks, so
  // a visit to any other chat does not re-render the rail.
  const unseenMarkedAtRef = useRef(new Map<string, number>())
  useEffect(() => {
    const marked = unseenMarkedAtRef.current
    const now = Date.now()
    for (const id of observedDoneIds) if (!marked.has(id)) marked.set(id, now)
    for (const id of [...marked.keys()]) if (!observedDoneIds.has(id)) marked.delete(id)
  }, [observedDoneIds])
  const observedVisits = useLiveVisits(observedDoneIds)
  useEffect(() => {
    if (observedVisits.size === 0) return
    setObservedDoneIds((previous) => {
      const next = keepUnvisitedCompletions({
        marks: previous,
        markedAt: unseenMarkedAtRef.current,
        visitedAt: (id) => observedVisits.get(id),
      })
      return next === previous ? previous : new Set(next)
    })
  }, [observedVisits])
  // Marked unread, here or on any other device: the chat's visit clock went
  // back past its latest finish (`conversation.mark_unread`), and the mark
  // goes up until someone looks at it. Read off the record, so it is still
  // up after a restart. A finish since the rewind is the transitions' to
  // mark, and a visit since it is the person having read it.
  const rewoundVisits = useWorkspaceStore((state) => {
    let rewound = ''
    for (const workspace of state.workspaces) {
      if (typeof workspace.visitRewoundAt === 'number')
        rewound += `${workspace.id}=${workspace.visitRewoundAt}:${workspace.lastVisitedAt ?? ''};`
    }
    return rewound
  })
  useEffect(() => {
    if (!rewoundVisits) return
    const marked: string[] = []
    for (const workspace of useWorkspaceStore.getState().workspaces) {
      const rewoundAt = workspace.visitRewoundAt
      if (typeof rewoundAt !== 'number' || workspace.id === onScreenWorkspaceId) continue
      const finishedAt = latestFinishOf(workspace, conversationsByWorkspaceId.get(workspace.id) ?? NO_CONVERSATIONS)
      const visitedAt = typeof workspace.lastVisitedAt === 'number' ? workspace.lastVisitedAt : null
      if (finishedAt === null || finishedAt > rewoundAt) continue
      if (visitedAt !== null && visitedAt >= finishedAt) continue
      marked.push(workspace.id)
    }
    if (marked.length === 0) return
    setObservedDoneIds((previous) =>
      marked.every((id) => previous.has(id)) ? previous : new Set([...previous, ...marked]),
    )
  }, [rewoundVisits, conversationsByWorkspaceId, onScreenWorkspaceId])
  // The marks the visit clock says, which need no transition to have been
  // watched: two overnight scheduled runs nobody opened are green after a
  // reload, as they are on a paired machine following them. Idle is the
  // row's own reading: nothing working (its background agents and monitors
  // count) and nothing waiting on the person.
  //
  // The rows here are not drawn again for a visit (the manager's projection
  // leaves `lastVisitedAt` out, so a stamp every few seconds does not
  // re-render the list), so their visit clocks can be a visit behind: read
  // alone, a chat opened and left kept its green until something else about
  // it changed. The rows' clocks pick the candidates, which can only be more
  // than the live ones mark (a visit only moves the clock on; a rewind is
  // `rewoundVisits`' to mark), and the store is watched for the candidates'
  // clocks alone, which are read live.
  const finishedAtOf = useCallback(
    (workspace: Workspace) =>
      latestFinishOf(workspace, conversationsByWorkspaceId.get(workspace.id) ?? NO_CONVERSATIONS),
    [conversationsByWorkspaceId],
  )
  const idleOf = useCallback(
    (id: string) => {
      const activity = activityByWorkspaceId[id]
      return (
        activity !== 'working' &&
        activity !== 'needs-input' &&
        typeof terminalRecencyByWorkspaceId[id]?.workingSince !== 'number'
      )
    },
    [activityByWorkspaceId, terminalRecencyByWorkspaceId],
  )
  const visitClockCandidatesRef = useRef<ReadonlySet<string> | undefined>(undefined)
  const visitClockCandidateIds = useMemo(() => {
    const next = visitClockCompletions({
      workspaces,
      finishedAt: finishedAtOf,
      idle: idleOf,
      onScreenWorkspaceId,
      previous: visitClockCandidatesRef.current,
    })
    visitClockCandidatesRef.current = next
    return next
  }, [workspaces, finishedAtOf, idleOf, onScreenWorkspaceId])
  const candidateVisits = useLiveVisits(visitClockCandidateIds)
  const visitClockDoneRef = useRef<ReadonlySet<string> | undefined>(undefined)
  const visitClockDoneIds = useMemo(() => {
    if (visitClockCandidateIds.size === 0) return visitClockCandidateIds
    const next = visitClockCompletions({
      workspaces: workspaces.filter((workspace) => visitClockCandidateIds.has(workspace.id)),
      finishedAt: finishedAtOf,
      idle: idleOf,
      onScreenWorkspaceId,
      visitedAt: (workspace) => candidateVisits.get(workspace.id) ?? workspace.lastVisitedAt,
      previous: visitClockDoneRef.current,
    })
    visitClockDoneRef.current = next
    return next
  }, [visitClockCandidateIds, candidateVisits, workspaces, finishedAtOf, idleOf, onScreenWorkspaceId])
  return useMemo<ReadonlySet<string>>(() => {
    if (visitClockDoneIds.size === 0) return observedDoneIds
    if ([...visitClockDoneIds].every((id) => observedDoneIds.has(id))) return observedDoneIds
    return new Set([...observedDoneIds, ...visitClockDoneIds])
  }, [observedDoneIds, visitClockDoneIds])
}

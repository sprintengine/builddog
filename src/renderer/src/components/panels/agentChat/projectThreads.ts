import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { STUDIO_CONVERSATIONS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import type { StudioArtifact } from '../../../../../../packages/studio-protocol/src/public'
import type { ConversationSubagent } from '../../../../../../packages/conversation-protocol/src/public'
import type { ConversationKey } from '../../../../../shared/conversation-runtime'
import {
  groupProjectThreads,
  type ProjectThreadGroup,
  type ProjectThreadShown,
} from '../../../../../shared/conversation/projectThreads'
import { useArtifactsOfChats, type FollowedChat } from './artifacts/chatArtifacts'
import type { ConversationTransport } from './conversationTransport'
import { useRemoteChat } from './remoteChatRegistry'

// What a project's chat has going on beside itself: its threads as its own
// server says them, and what the agent and its threads made. The chat's view
// follows both, over the chat's own transport, so a project on any machine
// reads the same, and says them here for what stands outside it: the
// project's card, and the counts above the message box.

/** An artifact of the project, and the chat that made it. */
export type ProjectArtifact = {
  artifact: StudioArtifact
  /** The project's own agent, or the thread that made it. */
  agentId: string
  /** The thread's name; null for the project's own agent. */
  thread: string | null
  transport: ConversationTransport
  key: ConversationKey
}

export type ProjectThreadsNow = {
  threads: readonly ConversationSubagent[]
  groups: Record<ProjectThreadGroup, ConversationSubagent[]>
  shownOf: (thread: Pick<ConversationSubagent, 'agentId'>) => ProjectThreadShown
  /** Newest change first. */
  artifacts: readonly ProjectArtifact[]
}

const published = new Map<string, ProjectThreadsNow>()
const listeners = new Set<() => void>()
const keyOf = (workspaceId: string, agentId: string) => `${workspaceId}\0${agentId}`
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function publish(key: string, now: ProjectThreadsNow | null): void {
  if (now) published.set(key, now)
  else published.delete(key)
  for (const listener of [...listeners]) listener()
}

/** A project's threads and artifacts, while its chat is drawn; null for any other chat. */
export function useProjectThreads(workspaceId: string, agentId: string | null): ProjectThreadsNow | null {
  const read = () => (agentId ? (published.get(keyOf(workspaceId, agentId)) ?? null) : null)
  return useSyncExternalStore(subscribe, read, read)
}

const NO_THREADS: readonly ConversationSubagent[] = []
const madeAt = (artifact: StudioArtifact): number => artifact.versions[0]?.at ?? 0

/** Called once by a project's chat view. `on` is false in every other chat, which then follows nothing. */
export function useFollowProjectThreads(input: {
  on: boolean
  workspaceId: string
  agentId: string
  /** The chat's id on the server that holds it. */
  chatId: string
  workspaceRoot: string
  transport: ConversationTransport
  /** When the person last wrote in the project's chat. */
  personAt: number | null
}): void {
  const { on, workspaceId, agentId, chatId, workspaceRoot, transport, personAt } = input
  const [threads, setThreads] = useState(NO_THREADS)
  const followPush = transport.services.followPush
  useEffect(() => {
    setThreads(NO_THREADS)
    if (!on || !followPush) return undefined
    return followPush({
      topic: 'conversation.subagents',
      params: { key: { workspaceId: chatId, agentId } },
      capability: STUDIO_CONVERSATIONS_CAPABILITY,
      onPayload: (frame) => setThreads(frame.subagents),
    })
  }, [on, followPush, chatId, agentId])

  const remote = useRemoteChat(on ? workspaceId : '', on ? agentId : null)
  const subagentTransport = remote?.agentId === agentId ? remote.subagentTransport : null
  const ids = threads.map((thread) => thread.agentId).join('\n')
  const chats = useMemo<FollowedChat[]>(
    () =>
      on
        ? [agentId, ...ids.split('\n').filter(Boolean)].map((id) => ({
            transport: id === agentId || !subagentTransport ? transport : subagentTransport(id),
            key: { workspaceId, agentId: id, workspaceRoot },
          }))
        : [],
    [on, agentId, ids, transport, subagentTransport, workspaceId, workspaceRoot],
  )
  const saved = useArtifactsOfChats(chats)

  const now = useMemo<ProjectThreadsNow>(() => {
    const names = new Map(threads.map((thread) => [thread.agentId, thread.title]))
    const artifacts = chats
      .flatMap(({ transport, key }, index) =>
        (saved[index] ?? []).map((artifact) => ({
          artifact,
          agentId: key.agentId,
          thread: names.get(key.agentId) ?? null,
          transport,
          key,
        })),
      )
      .sort((a, b) => madeAt(b.artifact) - madeAt(a.artifact))
    const shownOf = (thread: Pick<ConversationSubagent, 'agentId'>): ProjectThreadShown => {
      const newest = artifacts.find((each) => each.agentId === thread.agentId)
      return { personAt, ...(newest ? { artifactAt: madeAt(newest.artifact) } : {}) }
    }
    return { threads, groups: groupProjectThreads(threads, shownOf), shownOf, artifacts }
  }, [threads, chats, saved, personAt])

  const key = keyOf(workspaceId, agentId)
  useEffect(() => {
    if (on) publish(key, now)
  }, [on, key, now])
  useEffect(() => (on ? () => publish(key, null) : undefined), [on, key])
}

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { STUDIO_CONVERSATIONS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import type {
  ConversationSubagent,
  ConversationSubagentPlace,
} from '../../../../../../packages/conversation-protocol/src/public'
import type { ConversationKey } from '../../../../../shared/conversation-runtime'
import { projectNow, type MadeInProject, type ProjectNow } from '../../../../../shared/conversation/projectThreads'
import { useArtifactsOfChats, type FollowedChat } from './artifacts/chatArtifacts'
import type { ConversationTransport } from './conversationTransport'
import { useRemoteChat } from './remoteChatRegistry'
import { chatOfPlace, placedTransport, useReachedThreads } from './threadPlaces'
import { environmentResting } from '../../../studio/environmentChats'

// What a project's chat has going on beside itself: its threads as its own
// server says them, and what the agent and its threads made. The chat's view
// follows both, over the chat's own transport, so a project on any machine
// reads the same, and says them here for what stands outside it: the
// project's card, and the counts above the message box.

/** An artifact of the project, and how the chat that made it is reached. */
export type ProjectArtifact = MadeInProject & { transport: ConversationTransport; key: ConversationKey }

export type ProjectThreadsNow = Omit<ProjectNow, 'artifacts'> & {
  artifacts: readonly ProjectArtifact[]
  /** Whether the project's server has said its threads yet. */
  heard: boolean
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

/**
 * A project's threads that run on another machine than the project, while its
 * chat is drawn. The window has no record of one, whichever machine keeps the
 * project, so whatever lists a chat's agents by their records adds these.
 */
export function useThreadsElsewhere(workspaceId: string, agentId: string | null): readonly ConversationSubagent[] {
  const threads = useProjectThreads(workspaceId, agentId)?.threads ?? NO_THREADS
  return useMemo(() => {
    const elsewhere = threads.filter((thread) => thread.elsewhere)
    return elsewhere.length ? elsewhere : NO_THREADS
  }, [threads])
}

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
  // The threads and where each is, which alone decide what is followed: a step that one takes does not.
  const placed = JSON.stringify(threads.map(({ agentId: id, elsewhere }) => [id, elsewhere] as const))
  const reached = useReachedThreads(threads)
  const chats = useMemo<FollowedChat[]>(() => {
    if (!on) return []
    const key = (id: string) => ({ workspaceId, agentId: id, workspaceRoot })
    const threadsAt = JSON.parse(placed) as [string, ConversationSubagentPlace | undefined][]
    return [
      { transport, key: key(agentId) },
      ...threadsAt.flatMap(([id, elsewhere]): FollowedChat[] => {
        if (!elsewhere) return [{ transport: subagentTransport ? subagentTransport(id) : transport, key: key(id) }]
        const chat = chatOfPlace(elsewhere)
        // What it made is no reason to start a machine that rests. Going to the thread starts it.
        if (!chat || environmentResting(chat.environment.route)) return []
        return [{ transport: placedTransport(chat, id), key: key(id) }]
      }),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reached` is what of the machines `chatOfPlace` reads
  }, [on, agentId, placed, reached, transport, subagentTransport, workspaceId, workspaceRoot])
  const saved = useArtifactsOfChats(chats)

  const now = useMemo<ProjectThreadsNow>(() => {
    const at = new Map(chats.map(({ key }, index) => [key.agentId, index]))
    const read = projectNow({ agentId, threads, savedBy: (id) => saved[at.get(id) ?? -1], personAt })
    return {
      ...read,
      artifacts: read.artifacts.map((made) => ({ ...made, ...chats[at.get(made.agentId)!]! })),
      heard: threads !== NO_THREADS || !followPush,
    }
  }, [agentId, threads, chats, saved, personAt, followPush])

  const key = keyOf(workspaceId, agentId)
  useEffect(() => {
    if (on) publish(key, now)
  }, [on, key, now])
  useEffect(() => (on ? () => publish(key, null) : undefined), [on, key])
}

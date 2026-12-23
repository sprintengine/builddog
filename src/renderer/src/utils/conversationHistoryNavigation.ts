import { useCallback, useSyncExternalStore } from 'react'
import type { ConversationThread } from '../../../shared/conversation-index'
import { useWorkspaceStore } from '../store/workspaceStore'
import { revealAgentTerminalTab } from './agentTabReveal'
import { windowChatServices } from '../components/panels/agentChat/windowChat'
import { conversationAgentRuntimePatch } from '../components/workspace/conversationSpawnOptions'

/** How a jump to an item ended. `failed` is a page of history that would not load, which the chat says itself. */
export type ConversationJumpEnd = 'shown' | 'missing' | 'failed'

/**
 * Where a chat is asked to land: a message by its place in the log, as a search
 * match names one, or an item by its id, as the activity service names one.
 */
export type ConversationJump = number | { item: string; end: (how: ConversationJumpEnd) => void }

const jumps = new Map<string, ConversationJump>()

/** Replaces the chat's jump, or takes it away. One that was still under way has nothing left to say. */
function setJump(key: string, next: ConversationJump | null, how: ConversationJumpEnd = 'shown'): void {
  const before = jumps.get(key)
  if (next === null) jumps.delete(key)
  else jumps.set(key, next)
  if (typeof before === 'object' && before !== next) before.end(how)
  notify()
}
const listeners = new Set<() => void>()
function notify() {
  for (const listener of listeners) listener()
}
export function openConversationHistory(workspaceId: string, thread: ConversationThread, seq?: number): boolean {
  const store = useWorkspaceStore.getState()
  if (!store.workspaces.some((workspace) => workspace.id === workspaceId)) return false
  store.updateAgent(workspaceId, thread.agentId, {
    ...conversationAgentRuntimePatch(thread.providerId, thread.model),
    name: thread.title,
  })
  if (seq !== undefined) {
    setJump(`${workspaceId}:${thread.agentId}`, seq)
  }
  return revealAgentTerminalTab({ workspaceId, agentId: thread.agentId, name: thread.title })
}
/**
 * Open a chat at a message the palette found in it. An agent the chat still
 * has is revealed as it is — its name is the person's, and a search result is
 * no reason to rename it. One the chat no longer holds (its tab closed long
 * ago) is restored from its saved thread first, the way reopening history does.
 */
export async function openConversationMatch(input: {
  workspaceRoot: string
  workspaceId: string
  agentId: string
  seq: number
}): Promise<boolean> {
  const workspace = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === input.workspaceId)
  if (!workspace) return false
  const agent = workspace.agents?.[input.agentId]
  if (agent) {
    setJump(`${input.workspaceId}:${input.agentId}`, input.seq)
    return revealAgentTerminalTab({ workspaceId: input.workspaceId, agentId: input.agentId, name: agent.name })
  }
  const result = await windowChatServices()
    .history.threads({ workspaceRoot: input.workspaceRoot, workspaceId: input.workspaceId })
    .catch(() => null)
  const thread = result?.ok ? result.threads.find((candidate) => candidate.agentId === input.agentId) : undefined
  if (thread) return openConversationHistory(input.workspaceId, thread, input.seq)
  // The thread is gone from under the result: the chat itself is still the
  // answer to what was searched for.
  useWorkspaceStore.getState().setActiveWorkspace(input.workspaceId)
  return false
}
/**
 * Land a chat this window draws at one of its messages, as a search match is
 * landed on: a paired machine's chat, whose pane here goes by its agent id there.
 */
export function requestConversationJump(workspaceId: string, agentId: string, seq: number): void {
  setJump(`${workspaceId}:${agentId}`, seq)
}
/** Land a chat this window draws at one of its items, and answer how that ended. */
export function requestConversationItem(
  workspaceId: string,
  agentId: string,
  item: string,
): Promise<ConversationJumpEnd> {
  return new Promise((end) => setJump(`${workspaceId}:${agentId}`, { item, end }))
}
/**
 * The item is among a sub-agent's steps: its own view takes the jump over, and
 * the chat has none any more. A lane's view goes by `laneJumpAgent`.
 */
export function handJumpToLane(workspaceId: string, agentId: string, laneId: string): void {
  const jump = jumps.get(`${workspaceId}:${agentId}`)
  if (typeof jump !== 'object') return
  jumps.delete(`${workspaceId}:${agentId}`)
  setJump(`${workspaceId}:${laneJumpAgent(agentId, laneId)}`, jump)
}
/** What a sub-agent's own view goes by here, in the place of a chat's agent. */
export function laneJumpAgent(agentId: string, laneId: string): string {
  return `${agentId}/lane/${laneId}`
}
export function clearConversationJump(workspaceId: string, agentId: string, how: ConversationJumpEnd = 'shown'): void {
  setJump(`${workspaceId}:${agentId}`, null, how)
}
export function usePendingConversationJump(workspaceId: string, agentId: string): ConversationJump | null {
  const snapshot = useCallback(() => jumps.get(`${workspaceId}:${agentId}`) ?? null, [workspaceId, agentId])
  return useSyncExternalStore(
    useCallback((listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }, []),
    snapshot,
    snapshot,
  )
}
export function layoutHasConversation(value: unknown, agentId: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => layoutHasConversation(entry, agentId))
  if (!value || typeof value !== 'object') return false
  const node = value as Record<string, unknown>,
    config = node.config as Record<string, unknown> | undefined
  if (node.component === 'agent' && config?.agentId === agentId) return true
  return Object.values(node).some(
    (entry) => entry && typeof entry === 'object' && layoutHasConversation(entry, agentId),
  )
}

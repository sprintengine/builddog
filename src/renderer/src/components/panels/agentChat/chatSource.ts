import { useMemo, useSyncExternalStore } from 'react'

import { copy as appCopy } from '../../../../../shared/copy'
import { useLocalChatBinding, type ChatBinding } from './chatBinding'
import { readOnlyConversationTransport, type ConversationTransport } from './conversationTransport'
import { useRemoteChat, type RemoteChatEntry } from './remoteChatRegistry'
import { showsLastKnown, watchLastKnownShown } from './useConversationSession'

// How to read a chat from outside its own view, wherever it runs: a chat here is
// found by its record, and a chat on a paired machine by the pane that says it
// is open here, or by its parent's when it is a sub-agent over there with no
// pane of its own yet.

export type ChatSource = {
  binding: ChatBinding
  /** What its session is keyed by. */
  root: string
  /** The transport to read it through; null for a chat here, read through the tree's. */
  transport: ConversationTransport | null
  /** Its entry, for a chat on a paired machine. */
  remote: RemoteChatEntry | null
}

export function useChatSource(workspaceId: string, agentId: string | null): ChatSource | null {
  const local = useLocalChatBinding(workspaceId, agentId ?? '')
  const remote = useRemoteChat(workspaceId, local || !agentId ? null : agentId)
  const binding = local ?? remote?.binding ?? null
  const root = binding ? (binding.sessionRoot ?? binding.workspaceRoot) : null
  const live =
    !remote || local ? null : remote.agentId === agentId ? remote.transport : remote.subagentTransport(agentId!)
  const transport = useReadOnlyWhileCopyShown(live, remote?.transport ?? null)
  if (!agentId || !binding || !root) return null
  if (!remote || local) return { binding, root, transport: null, remote: null }
  return { binding, root, transport, remote }
}

/**
 * A chat's transport as anything outside its view is handed it (a sub-agent's
 * lane, its docks, the library beside it): read only, as the view's own is,
 * while the chat (`owner`) or the one it names draws its last-known
 * conversation, so nothing read off that copy reaches the machine.
 */
export function useReadOnlyWhileCopyShown(
  transport: ConversationTransport | null,
  owner: ConversationTransport | null = transport,
): ConversationTransport | null {
  const shown = useSyncExternalStore(
    watchLastKnownShown,
    () => (transport !== null && showsLastKnown(transport)) || (owner !== null && showsLastKnown(owner)),
    () => false,
  )
  return useMemo(
    () =>
      transport && shown
        ? readOnlyConversationTransport(
            transport,
            appCopy.panels.agentChatView.readOnlyUntilConnected(transport.environment.label ?? ''),
          )
        : transport,
    [transport, shown],
  )
}

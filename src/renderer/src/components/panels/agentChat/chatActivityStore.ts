import { useEffect, useMemo, useReducer, useSyncExternalStore } from 'react'

import { deriveChatActivity } from './chatActivity'
import type { TranscriptEntry } from './conversationProjection'

// What each open chat says about the files it changed, for the agent's card,
// which draws it outside the chat: whether an agent is editing now, and
// whether the changes moved since the person last opened them. The chat view
// publishes; nothing that reads this reads a transcript.

export type ChatChangesActivity = {
  /** An agent is editing right now. */
  live: boolean
  /** The changes moved since the person last opened them. */
  unseen: boolean
  markSeen: () => void
}

const published = new Map<string, ChatChangesActivity>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const keyOf = (workspaceId: string, agentId: string) => `${workspaceId}\0${agentId}`

function publish(key: string, value: ChatChangesActivity | null): void {
  if (value === null) {
    if (!published.delete(key)) return
  } else published.set(key, value)
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useChatChanges(workspaceId: string | null, agentId: string | null): ChatChangesActivity | null {
  return useSyncExternalStore(subscribe, () =>
    workspaceId && agentId ? (published.get(keyOf(workspaceId, agentId)) ?? null) : null,
  )
}

// What each chat's changes were when the person last opened them. Kept for the
// session only: "new since you looked" is about this sitting.
const seen = new Map<string, string>()

/** Called once per chat view: says what the chat changed, and takes it back when the view goes. */
export function usePublishChatChanges({
  workspaceId,
  agentId,
  entries,
  added,
  removed,
}: {
  workspaceId: string
  agentId: string
  entries: readonly TranscriptEntry[]
  /** The checkout's changed lines, as the composer strip counts them; null where it cannot. */
  added: number | null
  removed: number | null
}): void {
  const { edits } = useMemo(() => deriveChatActivity(entries), [entries])
  const key = keyOf(workspaceId, agentId)
  const files = edits.paths.length
  const version = `${files}:${added ?? ''}:${removed ?? ''}`
  // A seen mark is kept outside React, so opening the changes redraws through this.
  const [, redraw] = useReducer((value: number) => value + 1, 0)
  const unseen = seen.get(key) !== version
  const value = useMemo<ChatChangesActivity | null>(
    () =>
      files === 0
        ? null
        : {
            live: edits.live,
            unseen,
            markSeen: () => {
              seen.set(key, version)
              redraw()
            },
          },
    [edits.live, files, key, unseen, version],
  )
  useEffect(() => publish(key, value), [key, value])
  useEffect(() => () => publish(key, null), [key])
}

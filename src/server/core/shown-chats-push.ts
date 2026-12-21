import { randomUUID } from 'node:crypto'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { STUDIO_WORKSPACE_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'

// The desktop's server tells each server that it owns (each WSL distribution,
// each SSH machine and each chat container) which of that server's chats this
// desktop's windows have in front (`workspaceSync.setShownChats`). The rest
// sweep runs on that server, where the chat is, and it never settles a chat
// that the person is looking at; the server holds no windows of its own to
// know that. Each server is told when it connects and again whenever the list
// for it changes. What was last sent to each is remembered, so a change in the
// windows that does not touch a server's chats sends it nothing.

export type ShownChatsPushDeps = {
  /** This desktop's Studio id, which each server keeps its list under. */
  desktop: string
  /** The chats of the server at a route that this desktop's windows have in front now. */
  shownFor(route: string): readonly string[]
  /** Hear each change to the windows. Returns the unsubscriber. */
  onChanged(listener: () => void): () => void
  log?(message: string): void
}

export type ShownChatsPush = {
  /** A server that this desktop owns has connected, on this owner client of it. */
  follow(route: string, owner: StudioClient): void
  dispose(): void
}

type Followed = {
  owner: StudioClient
  /** What was last sent, as text, or null when nothing has gone or the last send failed. */
  sent: string | null
  stop(): void
}

export function createShownChatsPush(deps: ShownChatsPushDeps): ShownChatsPush {
  const followed = new Map<string, Followed>()
  let disposed = false

  async function push(route: string, entry: Followed): Promise<void> {
    if (disposed || followed.get(route) !== entry || entry.owner.state === 'closed') return
    if (!entry.owner.supports(STUDIO_WORKSPACE_SYNC_CAPABILITY)) return
    const workspaceIds = [...deps.shownFor(route)].sort()
    const text = JSON.stringify(workspaceIds)
    if (text === entry.sent) return
    entry.sent = text
    try {
      await entry.owner.request('workspaceSync.setShownChats', {
        commandId: randomUUID(),
        desktop: deps.desktop,
        workspaceIds,
      })
    } catch (error) {
      // Sent again with the next change, unless a newer list has gone since.
      if (entry.sent === text) entry.sent = null
      deps.log?.(
        `${route} was not told which of its chats are on screen: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const stopListening = deps.onChanged(() => {
    for (const [route, entry] of followed) void push(route, entry)
  })

  return {
    follow(route, owner) {
      if (disposed) return
      followed.get(route)?.stop()
      const entry: Followed = {
        owner,
        sent: null,
        stop: () => {
          if (followed.get(route) === entry) followed.delete(route)
        },
      }
      followed.set(route, entry)
      owner.closed.then(entry.stop, entry.stop)
      void push(route, entry)
    },
    dispose() {
      disposed = true
      stopListening()
      for (const entry of [...followed.values()]) entry.stop()
    },
  }
}

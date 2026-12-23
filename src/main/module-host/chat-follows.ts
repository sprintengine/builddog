// Following a chat's log on behalf of an extension: the one way the
// conversation service (`follow`, the extension's own chats) and the activity
// service (`followSteps`, any chat of the person's) do it.
//
// A chat that the host does not know yet (a saved chat whose workspace is not
// loaded at startup) is followed from the moment it is known. Until then the
// follow delivers nothing, which is also all that a ref naming nothing the
// caller may read ever gets. A chat whose record goes ends its stream with a
// sentence.

import type { ConversationSessionFrame, ConversationSubscribeInput } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'

/**
 * Follow one conversation's log from a cursor: snapshot (or only the events
 * after the cursor), a `synchronized` fence, then live events. The session
 * API's `subscribe`, which every other follower uses too.
 */
export type ChatFollowSource = (
  input: ConversationSubscribeInput,
  listener: (frame: ConversationSessionFrame) => void,
) => { dispose(): void; ready: Promise<void> }

export type ChatFollowRequest = {
  ref: { workspaceId: string; agentId: string }
  cursor: Omit<ConversationSubscribeInput, 'key'>
  /** The chat as the caller may read it now, or null. Read again at every frame. */
  find: () => { workingRoot: string | null } | null
  /** What the stream ends with when the chat can no longer be read. */
  gone: string
  deliver: (frame: ConversationSessionFrame) => void
}

export type ChatFollows = {
  /** Start a follow. Returns what ends it. */
  open(request: ChatFollowRequest): () => void
  /** End every follow. */
  dispose(): void
}

export function createChatFollows(deps: {
  follow: ChatFollowSource
  onWorkspacesChanged?: (listener: () => void) => () => void
}): ChatFollows {
  const closers = new Set<() => void>()
  // Follows of chats the host does not know yet, each tried again whenever the
  // workspaces change.
  const pending = new Set<() => void>()
  let unsubscribeWorkspaces: (() => void) | null = null

  function wait(retry: () => void): void {
    pending.add(retry)
    unsubscribeWorkspaces ??=
      deps.onWorkspacesChanged?.(() => {
        for (const waiting of [...pending]) waiting()
      }) ?? null
  }
  function stopWaiting(retry: () => void): void {
    pending.delete(retry)
    if (pending.size > 0) return
    unsubscribeWorkspaces?.()
    unsubscribeWorkspaces = null
  }

  return {
    open({ ref, cursor, find, gone, deliver }) {
      let open = true
      let handle: { dispose(): void } | null = null
      const send = (frame: ConversationSessionFrame) => {
        try {
          deliver(frame)
        } catch {
          // An extension's callback throwing is its own problem; the stream goes on.
        }
      }
      const close = () => {
        if (!open) return
        open = false
        handle?.dispose()
        closers.delete(close)
        stopWaiting(retry)
      }
      const start = (chat: { workingRoot: string | null }) => {
        if (!chat.workingRoot) {
          close()
          send({
            type: 'error',
            message: copy.main.moduleHost.moduleConversationService.workspaceHasNoProjectFolder(ref.workspaceId),
          })
          return
        }
        handle = deps.follow(
          { key: { workspaceRoot: chat.workingRoot, workspaceId: ref.workspaceId, agentId: ref.agentId }, ...cursor },
          (frame) => {
            if (!open) return
            if (!find()) {
              close()
              send({ type: 'error', message: gone })
              return
            }
            send(frame)
          },
        )
        // A follow undone before the join answered drops what it set up.
        if (!open) handle.dispose()
      }
      function retry(): void {
        if (!open) return
        const known = find()
        if (!known) return
        stopWaiting(retry)
        start(known)
      }
      closers.add(close)
      const known = find()
      if (known) start(known)
      else wait(retry)
      return close
    },
    dispose() {
      for (const close of [...closers]) close()
    },
  }
}

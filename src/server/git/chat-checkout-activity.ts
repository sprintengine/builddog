import type { ResolvedCheckoutFacts } from '../../main/checkout-resolve'
import type { ConversationEvent } from '../../shared/conversation-runtime'

export type ChatCheckoutActivityDeps = {
  onEvent(listener: (event: ConversationEvent) => void): unknown
  /** The folder the event's chat works in on this machine, or null where it has none. */
  folderOf(event: ConversationEvent): string | null
  /** Drop the change counts held for this one folder (workspace-change-summary.ts). */
  dropCounts(folder: string): void
  resolveCheckout(folder: string): Promise<ResolvedCheckoutFacts | null>
  /** The checkout's working tree moved (git-repo-watch.ts `noteActivity`). */
  noteActivity(gitRoot: string): void
}

/**
 * Tells the git watch that a chat worked in its checkout, so the sidebar's
 * counts and the open git views of that one checkout are read again. A file an
 * agent edits moves nothing in the git directory, and the turn's checkpoint
 * refs, which every checkout of the repository shares, are left out of the
 * watch (`isCheckpointRef`), so nothing else would say it.
 *
 * Said for a turn that took a checkpoint, which is one that ran a tool that may
 * write, and for a revert, which writes files outside any turn.
 */
export function followChatCheckoutActivity(deps: ChatCheckoutActivityDeps): void {
  deps.onEvent((event) => {
    const worked =
      event.type === 'turn_completed' || event.type === 'turn_failed'
        ? event.payload?.checkpointTurnSeq !== undefined
        : event.type === 'session_updated' && event.payload?.revertedAfterSeq !== undefined
    if (!worked) return
    const folder = deps.folderOf(event)
    if (!folder) return
    // Now, and not when the watch says so, which is a moment later, or never
    // while no window is in front. This event makes a phone and other machines
    // ask for their list of chats again, and that list would be answered with
    // counts from before the work. Only this folder's are read again for it.
    deps.dropCounts(folder)
    void deps
      .resolveCheckout(folder)
      .then((facts) => {
        if (facts?.gitRoot) deps.noteActivity(facts.gitRoot)
      })
      // Git could not answer: the watch's slow fallback still reads it.
      .catch(() => undefined)
  })
}

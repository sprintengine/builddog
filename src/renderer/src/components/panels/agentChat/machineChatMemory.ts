import { chatMemoryEnvironmentOf } from './chatMemoryKeys'
import { forgetConversationViews } from './conversationViewState'
import { composerDraftStore } from './draftStore'
import { forgetForkedAttachments } from './forkedAttachments'

// What this window remembers of each chat is filed under the chat's address
// and agent (`chatMemoryKeys.ts`), and the address names the chat's
// environment: its agents' drafts and pending sends, how each conversation
// was left, and the pictures a fork's composer is handed. When an environment
// leaves the window's list (a machine forgotten, a desktop unpaired), what is
// filed under it goes from every one of them, beside the chats' last-known
// lists and snapshots (`knowEnvironments`), however the machine was removed.
// Each store lets go on its own: one that fails leaves the others to finish.

/** A window's memory of its chats, by environment. */
export type ChatMemory = {
  /** Let go of everything filed under an environment not named. */
  keepOnly(environmentIds: ReadonlySet<string>): void
}

/** The window's own chat memory; null where there is no window storage (a test, a worker). */
export function windowChatMemory(): ChatMemory | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  return {
    keepOnly: (environmentIds) => {
      // A key that names no address (a chat whose environment has not said its id) is kept.
      const isGone = (key: string) => {
        const environmentId = chatMemoryEnvironmentOf(key)
        return environmentId !== null && !environmentIds.has(environmentId)
      }
      const clears: [string, () => void][] = [
        ['drafts and pending sends', () => composerDraftStore().getState().forgetChats(isGone)],
        ['conversation views', () => forgetConversationViews(isGone)],
        ["forks' pictures", () => forgetForkedAttachments(isGone)],
      ]
      for (const [what, clear] of clears) {
        try {
          clear()
        } catch (error) {
          console.warn(
            `[chat-memory] could not let go of a forgotten machine's ${what}:`,
            error instanceof Error ? error.message : error,
          )
        }
      }
    },
  }
}

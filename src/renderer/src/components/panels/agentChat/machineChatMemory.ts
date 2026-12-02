import { formatEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import type { ChatView } from '../../../../../shared/chat-views'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { chatMemoryEnvironmentOf } from './chatMemoryKeys'
import { forgetConversationViews } from './conversationViewState'
import { composerDraftStore } from './draftStore'

// What this window remembers of a forgotten machine's chats (their agents'
// drafts, pending sends and how each conversation was left) goes with the
// machine. It is filed by the chat's environment (`chatMemoryKeys.ts`), so
// each store lets go of what it holds for that environment, each on its own:
// one that fails leaves the others to finish.

/**
 * The environments a route forgotten takes its chats' memory with: those its
 * views and the environment list name it by, less any still reached by
 * another route, whose chats are still there to be typed into.
 */
export function environmentsForgottenWith(
  route: string,
  views: readonly Pick<ChatView, 'route' | 'environmentId'>[],
  environments: readonly Pick<EnvironmentEntry, 'environmentId' | 'routes'>[],
): Set<string> {
  const ids = new Set<string>()
  for (const view of views) if (view.route === route && view.environmentId) ids.add(view.environmentId)
  const reachedElsewhere = new Set<string>()
  for (const entry of environments) {
    if (!entry.environmentId) continue
    const routes = entry.routes.map((each) => formatEnvironmentRoute(each))
    if (routes.includes(route)) ids.add(entry.environmentId)
    if (routes.some((each) => each !== route)) reachedElsewhere.add(entry.environmentId)
  }
  for (const id of reachedElsewhere) ids.delete(id)
  return ids
}

/**
 * Let go of this window's memory of the chats a forgotten route reached. Run
 * before its views go, while they still say which environment they were in.
 */
export function forgetMachineChatMemory(route: string, views: readonly ChatView[]): void {
  const ids = environmentsForgottenWith(route, views, currentEnvironments())
  if (ids.size === 0) return
  const isGone = (key: string) => {
    const environmentId = chatMemoryEnvironmentOf(key)
    return environmentId !== null && ids.has(environmentId)
  }
  const clears: [string, () => void][] = [
    ['drafts', () => composerDraftStore().getState().forgetChats(isGone)],
    ['conversation views', () => forgetConversationViews(isGone)],
  ]
  for (const [what, clear] of clears) {
    try {
      clear()
    } catch (error) {
      console.warn(
        `[chat-memory] could not forget a machine's ${what}:`,
        error instanceof Error ? error.message : error,
      )
    }
  }
}

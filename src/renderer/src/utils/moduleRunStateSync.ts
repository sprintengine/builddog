/**
 * Pushes each module chat's run state to main.
 *
 * Main's rest sweep never settles a chat of a type other than the standard
 * one until a window has told it about the chat, since a run could be in
 * flight in it. No module reports runs any more, so the windows push `null`
 * for each such chat (an old saved one), and it settles as any other chat.
 *
 * Nothing goes until the third-party modules have loaded. After that the
 * reading is taken again a moment after the store's chats change (a burst of
 * changes is one reading) and on a slow beat besides. Only those chats are
 * read, none at all when there are none, and an unchanged reading is not sent
 * again. Mounted once from `WorkspaceManager`.
 */
import type { LifecycleState } from '../../../shared/lifecycle-state'
import { onThirdPartyRendererModulesLoaded } from '../modules'
import { useWorkspaceStore } from '../store/workspaceStore'
import type { Workspace } from '../../../shared/workspace'
import { workspaceSyncApi, workspaceSyncReachable } from '../studio/workspaceSync'

/** How often the reading is taken again, which sends one that failed once more. */
const MODULE_RUN_STATE_POLL_MS = 30_000
/** How long a burst of store changes is gathered into one reading. */
const MODULE_RUN_STATE_DEBOUNCE_MS = 500

const moduleChats = (workspaces: readonly Workspace[]) =>
  workspaces.filter((workspace) => workspace.mode !== 'standard')

export function initModuleRunStateSync(): () => void {
  if (typeof window === 'undefined' || !workspaceSyncReachable('setModuleRunStates')) return () => undefined
  const api = workspaceSyncApi

  let loaded = false
  let lastPushed: string | null = null
  let debounce: ReturnType<typeof setTimeout> | null = null
  const push = (): void => {
    if (!loaded) return
    const chats = moduleChats(useWorkspaceStore.getState().workspaces)
    // No module chats now and none told before: nothing to say.
    if (chats.length === 0 && (lastPushed === null || lastPushed === '{}')) return
    const states: Record<string, LifecycleState | null> = {}
    for (const workspace of chats) states[workspace.id] = null
    const key = JSON.stringify(states)
    if (key === lastPushed) return
    lastPushed = key
    void api.setModuleRunStates(states).catch(() => {
      lastPushed = null
    })
  }
  const soon = (): void => {
    if (debounce !== null) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = null
      push()
    }, MODULE_RUN_STATE_DEBOUNCE_MS)
  }

  // Called at once when they have already loaded, and again on each reload.
  const stopLoaded = onThirdPartyRendererModulesLoaded(() => {
    loaded = true
    push()
  })
  const unsubscribe = useWorkspaceStore.subscribe((state, previous) => {
    if (state.workspaces !== previous.workspaces) soon()
  })
  const timer = setInterval(push, MODULE_RUN_STATE_POLL_MS)
  return () => {
    stopLoaded()
    unsubscribe()
    clearInterval(timer)
    if (debounce !== null) clearTimeout(debounce)
  }
}

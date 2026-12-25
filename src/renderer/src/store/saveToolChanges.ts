import type { WorkspaceWindowState } from '../../../shared/workspace'
import type { WindowChatView } from './windowChatViews'
import { toolsAreSaved, type LayoutSlice } from './slices/layoutSlice'
import { getCurrentWorkspaceWindowIdForSlice } from './workspaceSyncClient'

// A chat's open tools are saved with its layout (`updateLayout`), and most
// changes to them change the layout too. What does not, such as the page that
// a browser tab is on, or a tool that an agent opens in a chat that is not
// drawn, is saved from here once the tools have been still for a moment.

const STILL_FOR_MS = 500

type ToolsState = Pick<LayoutSlice, 'updateLayout'> & {
  chatViews: WindowChatView[]
  workspaceWindows: WorkspaceWindowState[]
}
type ToolsStore = {
  getState(): ToolsState
  subscribe(listener: (state: ToolsState, previous: ToolsState) => void): () => void
}

const heldHere = (state: ToolsState): readonly string[] =>
  state.workspaceWindows.find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())?.chats ?? []

export function saveToolChanges(store: ToolsStore): () => void {
  // The chats whose tools changed since the last look.
  const changed = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const save = () => {
    timer = null
    const keys = [...changed]
    changed.clear()
    for (const key of keys) {
      const state = store.getState()
      const view = state.chatViews.find((candidate) => candidate.key === key)
      // A chat that was never laid out (stamp 0) is laid out when it is first
      // drawn, which a save here would stop. Its tools are saved then.
      if (!view?.layoutModel || view.layoutEditedAt === 0 || !heldHere(state).includes(key)) continue
      if (toolsAreSaved(view)) continue
      state.updateLayout(key, view.layoutModel)
    }
  }
  const stop = store.subscribe((state, previous) => {
    if (state.chatViews === previous.chatViews) return
    let moved = false
    const before = new Map(previous.chatViews.map((view) => [view.key, view] as const))
    for (const view of state.chatViews) {
      const was = before.get(view.key)
      if (!was || was.paneState === view.paneState) continue
      changed.add(view.key)
      moved = true
    }
    if (!moved) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(save, STILL_FOR_MS)
  })
  return () => {
    stop()
    if (timer) clearTimeout(timer)
  }
}

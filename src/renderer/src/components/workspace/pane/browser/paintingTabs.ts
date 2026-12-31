import { useMemo } from 'react'
import { create } from 'zustand'

// The browser tabs of this window that have to go on painting while they are
// out of view: one that is being recorded, from the moment main asks for it
// until its last chunk is sent, and one that an agent works in, which it takes
// screenshots of. The pane reads it (WorkspacePaneBody's
// `hiddenBrowserLayerStyle`), because a tab parked outside the window paints
// nothing: a recording gets no frames and a screenshot never comes.

type PaintingTabsStore = {
  /** Who needs the frames, a recording's id or an agent's hold, to the tab and the workspace that tab is in. */
  needed: Record<string, { tabId: string; workspaceId: string }>
  begin: (by: string, tabId: string, workspaceId: string) => void
  end: (by: string) => void
}

export const usePaintingTabsStore = create<PaintingTabsStore>()((set) => ({
  needed: {},
  begin: (by, tabId, workspaceId) => set((state) => ({ needed: { ...state.needed, [by]: { tabId, workspaceId } } })),
  end: (by) =>
    set((state) => {
      if (!(by in state.needed)) return state
      const { [by]: _ended, ...needed } = state.needed
      return { needed }
    }),
}))

/** The tabs that go on painting out of view. */
export function usePaintingTabIds(): ReadonlySet<string> {
  const needed = usePaintingTabsStore((state) => state.needed)
  return useMemo(() => new Set(Object.values(needed).map((entry) => entry.tabId)), [needed])
}

/** The workspaces with such a tab. */
export function usePaintingWorkspaceIds(): ReadonlySet<string> {
  const needed = usePaintingTabsStore((state) => state.needed)
  return useMemo(() => new Set(Object.values(needed).map((entry) => entry.workspaceId)), [needed])
}

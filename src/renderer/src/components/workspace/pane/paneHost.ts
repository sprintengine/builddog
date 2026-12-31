import { createContext, useContext } from 'react'

// Where a pane tab's body is mounted: the workspace window's pane, or a window
// the tab was popped out into. A body reads it only for what differs in a
// window of its own, which has no chat beside it to hand a quote to, and is
// otherwise the same component in both.

export type PaneHost = 'pane' | 'pop-out'

export const PaneHostContext = createContext<PaneHost>('pane')

export function usePaneHost(): PaneHost {
  return useContext(PaneHostContext)
}

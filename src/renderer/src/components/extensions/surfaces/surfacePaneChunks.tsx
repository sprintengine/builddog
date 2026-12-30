import { Suspense, type ComponentProps, type ReactElement } from 'react'

import { preloadableLazy } from '../../../utils/preloadableLazy'
import type { SurfaceDoorPane as DoorPane } from './SurfaceDoorPane'
import type { SurfacePanelPane as PanelPane } from './SurfacePanelPane'

// The panes that draw an extension's surface, and the surface reader that they
// draw it with. A launch loads neither: the window fetches them once it has
// painted (main.tsx), so that the first panel or door that a person opens draws
// at once. One that is open as the window starts waits for them on the same
// empty pane that it shows until its server answers.
// scripts/lint-startup-graph.mjs fails when a launch reaches the reader again.

const doorPane = preloadableLazy<ComponentProps<typeof DoorPane>>(() =>
  import('./SurfaceDoorPane').then((module) => ({ default: module.SurfaceDoorPane })),
)
const panelPane = preloadableLazy<ComponentProps<typeof PanelPane>>(() =>
  import('./SurfacePanelPane').then((module) => ({ default: module.SurfacePanelPane })),
)

const waiting = <div className="h-full" aria-busy="true" />

export function SurfaceDoorPane(props: ComponentProps<typeof DoorPane>): ReactElement {
  return (
    <Suspense fallback={waiting}>
      <doorPane.Component {...props} />
    </Suspense>
  )
}

export function SurfacePanelPane(props: ComponentProps<typeof PanelPane>): ReactElement {
  return (
    <Suspense fallback={waiting}>
      <panelPane.Component {...props} />
    </Suspense>
  )
}

/** Fetch the panes ahead of the first surface. Best effort, and once. */
export function preloadSurfacePanes(): void {
  doorPane.preload()
  panelPane.preload()
}

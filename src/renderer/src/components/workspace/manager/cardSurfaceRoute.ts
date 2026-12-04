// Where a hosted card's `open.surface` lands.
//
// `home` named the card feed's own page, the Extensions home. That page became
// the Extensions page (owner, 2026-12-03), so `home` lands there. `plugins`
// and `skills` are views of the catalogue, which is the split `CardSurfaceView`
// states. `agent-clis`
// named a third view until the owner moved agent CLIs to Settings ▸ Agents
// (2026-09-25). The feed's view names are a permanent contract and published
// cards still name it, so it lands where that view's list went: Settings ▸
// Agents, on this machine — install is this machine's, and so is the list the
// view showed.

import type { CardSurfaceView } from '../../../../../shared/hosted-card-feed'
import { EXTENSIONS_DRAWER_VIEWS, type ExtensionsDrawerView } from '../globalSurface/extensions/extensionsSurfaceTarget'

export type CardSurfaceRoute =
  { kind: 'extensions-page' } | { kind: 'settings-agents' } | { kind: 'extensions'; view: ExtensionsDrawerView }

export function cardSurfaceRoute(view: CardSurfaceView): CardSurfaceRoute {
  switch (view) {
    case 'home':
      return { kind: 'extensions-page' }
    case 'agent-clis':
      return { kind: 'settings-agents' }
    case 'plugins':
      return { kind: 'extensions', view: EXTENSIONS_DRAWER_VIEWS.plugins }
    case 'skills':
      return { kind: 'extensions', view: EXTENSIONS_DRAWER_VIEWS.skills }
  }
}

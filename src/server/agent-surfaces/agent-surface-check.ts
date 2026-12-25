import {
  COMPONENT_CATALOG,
  isComponentName,
  type PropSpec,
} from '../../../packages/extension-sdk/src/components/catalog'
import type { ComponentNode } from '../../../packages/extension-sdk/src/components/tree'
import { SURFACE_PROTOCOL_VERSION } from '../../../packages/extension-sdk/src/components/surface-catalog'
import { fitsSurfaceLimits, kib, measureSurfaceValue } from '../../../packages/extension-sdk/src/surfaces/measure'
import { unholdableIn, type JsonObject } from '../../../packages/extension-sdk/src/surfaces/model'
import { SURFACE_PANEL_LIMITS } from '../../../packages/extension-sdk/src/surfaces/panel'
import type { PanelTreeNode } from '../../../packages/extension-sdk/src/testing-window'
import { copy } from '../../shared/copy'
import { loadOnce, outlinePanel } from '../extensions/surfaces/surface-check-tools'
import { withCatalogueHint } from './agent-surface-catalog'
import { errorMessage } from '../../shared/errors'

// Whether BuildDog would draw a surface that an agent wrote, checked by the
// same reader that every client draws it with (packages/surface-reader), so
// that what the agent is told is what a window would do: the catalogue's
// checks of each component and prop, the limits of a message, of the data and
// of the drawn tree, and the reader's warnings (a child that names no
// component). One thing is refused here that the reader draws: a box for a
// password. What is typed in a surface becomes its data and the agent's next
// message, in plain text, so an agent asks for a secret with `secret.ask`
// instead (agent-secrets.ts). A surface's data is held to what a panel's shared model may
// hold. Nothing here draws in a window.

/** What an agent's surface is, as it would be drawn. */
export type AgentSurfaceDraft = {
  surfaceId: string
  components: readonly Record<string, unknown>[]
  data: JsonObject
}

export type AgentSurfaceChecked = { ok: true; warnings: string[]; outline: string[] } | { ok: false; error: string }

type ReaderModule = typeof import('../../../packages/surface-reader/src/index')
// Loaded on the first check, so a server whose agents never draw a surface never loads the reader.
const loadReader = loadOnce((): Promise<ReaderModule> => import('../../../packages/surface-reader/src/index'))

/** The catalogue that every client that draws agents' surfaces knows. */
const FIRST_CATALOG = 8

/**
 * The oldest catalogue that has every component of a surface and every prop
 * that they are given. A client refuses a surface that is written for a newer
 * catalogue than its own, so a phone that has not been updated goes on drawing
 * each surface that it can, and says that it needs an update for the others.
 */
function catalogIdOf(components: AgentSurfaceDraft['components']): string {
  const since = components.flatMap(({ component, ...props }) => {
    if (!isComponentName(component)) return []
    const entry: { since: number; props: Readonly<Record<string, PropSpec>> } = COMPONENT_CATALOG[component]
    return [
      entry.since,
      ...Object.entries(entry.props).flatMap(([name, prop]) => (name in props ? (prop.since ?? []) : [])),
    ]
  })
  return `builddog/catalog/${Math.max(FIRST_CATALOG, ...since)}`
}

/** The A2UI messages that make a surface from nothing: the surface with its data, then its components. */
export function surfaceSnapshotMessages(draft: AgentSurfaceDraft): [Record<string, unknown>, Record<string, unknown>] {
  return [
    {
      version: SURFACE_PROTOCOL_VERSION,
      createSurface: { surfaceId: draft.surfaceId, catalogId: catalogIdOf(draft.components), dataModel: draft.data },
    },
    {
      version: SURFACE_PROTOCOL_VERSION,
      updateComponents: { surfaceId: draft.surfaceId, components: draft.components },
    },
  ]
}

/** Why a surface's data cannot be held, or null. */
export function surfaceDataProblem(data: JsonObject): string | null {
  const unholdable = unholdableIn(data, copy.server.agentSurfaces.theDataModel)
  if (unholdable) return unholdable
  const limits = {
    maxSize: SURFACE_PANEL_LIMITS.maxSharedSize,
    maxObjects: SURFACE_PANEL_LIMITS.maxObjects,
    maxDepth: SURFACE_PANEL_LIMITS.maxDepth,
  }
  return fitsSurfaceLimits(measureSurfaceValue(data, limits), limits)
    ? null
    : copy.server.agentSurfaces.dataTooLarge(kib(limits.maxSize))
}

/**
 * Whether a component would take a secret. An Input's `type` that is not
 * written out may become `password` later, so it counts too.
 */
const takesSecret = (component: Record<string, unknown>): boolean =>
  component.component === 'SecretField' ||
  (component.component === 'Input' &&
    component.type !== undefined &&
    component.type !== 'text' &&
    component.type !== 'search')

/** Draw a surface with the reader, as a client would, and say what it drew or why it would not. */
export async function checkAgentSurface(draft: AgentSurfaceDraft): Promise<AgentSurfaceChecked> {
  const said = copy.server.agentSurfaces
  const dataProblem = surfaceDataProblem(draft.data)
  if (dataProblem) return { ok: false, error: dataProblem }
  const secret = draft.components.find(takesSecret)
  if (secret) return { ok: false, error: said.noSecrets(String(secret.id)) }
  let module: ReaderModule
  try {
    module = await loadReader()
  } catch (error) {
    return { ok: false, error: said.readerMissing(errorMessage(error)) }
  }
  const reader = module.createSurfaceReader({ send: () => undefined, locale: 'en' })
  try {
    for (const message of surfaceSnapshotMessages(draft)) {
      const applied = reader.apply(message)
      if (!applied.ok) return { ok: false, error: said.notDrawn(withCatalogueHint(applied.error)) }
    }
    const view = reader.view()
    if (!view.ok) return { ok: false, error: said.notDrawn(view.error) }
    if (!view.tree) return { ok: false, error: said.noRoot }
    return {
      ok: true,
      warnings: [...view.warnings],
      // The tree as the reader checked it, every part of it, closed overlays and other tabs included.
      outline: outlinePanel(view.tree as ComponentNode as PanelTreeNode),
    }
  } finally {
    reader.dispose()
  }
}

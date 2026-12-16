import type { IJsonModel } from 'flexlayout-react'
import { workspaceSyncClient } from '../workspaceSyncClient'
import type { Workspace, WorkspaceId, WorkspaceWindowState } from '../../../../shared/workspace'
import { chatViewOfWorkspace, type WindowChatView } from '../windowChatViews'
import { getCurrentWorkspaceWindowIdForSlice } from './workspacesSlice'

export function modelContainsComponent(value: unknown, component: string): boolean {
  if (!value) return false
  if (Array.isArray(value)) {
    return value.some((entry) => modelContainsComponent(entry, component))
  }
  if (typeof value !== 'object') return false

  const record = value as Record<string, unknown>
  if (record.component === component) return true

  return Object.values(record).some((entry) => modelContainsComponent(entry, component))
}

function stripComponentTabsFromLayoutNode(node: unknown, component: string): unknown {
  if (!node || typeof node !== 'object') return node
  const record = node as Record<string, unknown>

  if (record.type === 'tab' && record.component === component) return null

  const rawChildren = record.children
  if (!Array.isArray(rawChildren)) return record

  const nextChildren = rawChildren
    .map((child) => stripComponentTabsFromLayoutNode(child, component))
    .filter((child) => child !== null && child !== undefined)

  // A node emptied BY the strip collapses; one that was empty to begin with
  // (FlexLayout persists an empty root tabset after the last tab closes) is
  // untouched content and keeps its identity below.
  if ((record.type === 'tabset' || record.type === 'row') && nextChildren.length === 0 && rawChildren.length > 0) {
    return null
  }

  // Nothing under this node was stripped: hand the same node back, so a heal
  // that runs on every hydration is a no-op by reference when there is nothing
  // to do (the store's merge() and the registry snapshot rely on that).
  if (
    nextChildren.length === rawChildren.length &&
    nextChildren.every((child, index) => child === rawChildren[index])
  ) {
    return record
  }

  const next: Record<string, unknown> = { ...record, children: nextChildren }
  if (record.type === 'tabset' && typeof record.selected === 'number') {
    next.selected = nextChildren.length === 0 ? 0 : Math.max(0, Math.min(record.selected, nextChildren.length - 1))
  }
  return next
}

function stripComponentTabsFromLayout(layoutModel: unknown, component: string): unknown {
  if (!layoutModel || typeof layoutModel !== 'object') return layoutModel
  const model = layoutModel as Record<string, unknown>
  const layout = model.layout
  if (!layout || typeof layout !== 'object') return layoutModel
  const nextLayout = stripComponentTabsFromLayoutNode(layout, component)
  if (nextLayout === layout) return layoutModel
  // A layout whose every tab was stripped collapses to null; fall back to an
  // empty root row (WorkspaceLayout's zero-tab empty state) rather than
  // restoring the original layout with the retired tab still in it.
  return { ...model, layout: nextLayout ?? { type: 'row', children: [] } }
}

export function stripSettingsTabsFromLayout(layoutModel: unknown): unknown {
  return stripComponentTabsFromLayout(layoutModel, 'settings')
}

// Components whose modules were retired. A profile written by an older build
// still names them in its persisted layout, and the model registry no longer
// resolves them, so a surviving tab would render an empty surface — drop them
// on hydration the same way the rail-to-pane move drops its tabs.
export const RETIRED_MODULE_TAB_COMPONENTS: readonly string[] = [
  // The knowledge graph panel (`memory-graph` module) was removed 2026-11-21.
  // It docked in the strip-less left rail, so a surviving tab would be an
  // unavailable surface with no strip to close it from.
  'memory-graph',
]

export function stripRetiredModuleTabsFromLayout(layoutModel: unknown): unknown {
  return RETIRED_MODULE_TAB_COMPONENTS.reduce(
    (model, component) => stripComponentTabsFromLayout(model, component),
    layoutModel,
  )
}

/**
 * A chat view with the tabs of retired modules stripped from its layout.
 * Reference-preserving when there is nothing to do, so it is safe on every
 * hydration, which is where it has to run: main owns the registry and hands
 * the renderer records that never pass the persist ladder.
 */
export function healRetiredLayout<T extends { layoutModel: IJsonModel }>(ws: T): T {
  const layoutModel = stripRetiredModuleTabsFromLayout(ws.layoutModel)
  if (layoutModel === ws.layoutModel) return ws
  return { ...ws, layoutModel: layoutModel as IJsonModel }
}

// A chat's layout lives on its view (`chatViews`, by key); the layout slice
// owns the layout-mutation action (updateLayout) and exports the layout-model
// helpers used by addWorkspace, the registry snapshot and persisted-state
// migrations.
interface LayoutSliceState {}

interface LayoutSliceActions {
  updateLayout: (id: WorkspaceId, model: IJsonModel) => void
}

export type LayoutSlice = LayoutSliceState & LayoutSliceActions

type LayoutSliceCarrier = {
  workspaces: Workspace[]
  chatViews: WindowChatView[]
  workspaceWindows: WorkspaceWindowState[]
}
type LayoutSliceSet = (mutator: (state: LayoutSliceCarrier) => void) => void

export function createLayoutSlice(set: LayoutSliceSet): LayoutSlice {
  return {
    // `layoutModel` is renderer-AUTHORED and main-PERSISTED. Only a
    // window can compute a layout change — FlexLayout lives here — so the model
    // is applied locally and then sent as a command; main stores it. Main needs
    // the field at all because a workspace it mints headlessly must be fully
    // formed, and a workspace with no layout is not.
    updateLayout: (id, model) => {
      let chat: string | null = null
      let held = false
      set((state) => {
        const view = chatViewOfWorkspace(state, id)
        if (!view) return
        view.layoutModel = model
        view.layoutEditedAt = Date.now()
        chat = view.key
        // Only the window holding a view writes its layout to the registry.
        held =
          state.workspaceWindows
            .find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
            ?.chats.includes(view.key) ?? false
      })
      if (chat && held) void workspaceSyncClient.dispatchUpdateChatLayout(chat, model)
    },
  }
}

import { useCallback, useEffect, useLayoutEffect } from 'react'
import { Actions, DockLocation, TabNode, TabSetNode, type Action, type Model } from 'flexlayout-react'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { setEditorGroupPlacer } from '../../../utils/modelRegistry'
import type { PaneDockKind, WorkspaceId } from '../../../../../shared/workspace'
import {
  DEFAULT_PANE_DOCKS,
  dockTab,
  learnDockOfTab,
  paneTabIdOfNode,
  paneTabJson,
  paneTabNodeId,
  paneTabNodes,
  revealNode,
} from './paneDock'
import { paneTabLabel } from './paneTabItem'
import { subscribePaneReveal, takePaneReveal } from './paneReveal'
import { notifyPaneSlotsMoved } from './paneSlots'
import { followSelectedNode, sideIsProjects } from './chatSide'

// Keeps a chat's layout in step with its tool tabs. The store says which tools
// are open and what each holds; the layout says where each one is. A tool
// opened anywhere (a command, an agent, the "+" of a strip) gets a
// tab where its kind is docked, and a tool closed anywhere loses its tab.

// The strip that a tab opened now should land in: the one whose "+" the person
// pressed. It holds only while `open` runs. The store reveals what it opened
// before `open` returns, so the layout docks it, or moves it, in that time.
const stripForNextTab = new Map<WorkspaceId, string>()

export function openPaneTabInStrip(workspaceId: WorkspaceId, tabsetId: string, open: () => void): void {
  stripForNextTab.set(workspaceId, tabsetId)
  try {
    open()
  } finally {
    stripForNextTab.delete(workspaceId)
  }
}

// The tabs that go to the chat's right side, wherever the person docks others of their kind.
const forSide = new Set<string>()

/** Has a tab that was just opened docked in the right side of its chat. */
export function dockTabInSide(paneTabId: string): void {
  forSide.add(paneTabId)
}

/** The strip a "+" asked for, while it is still in this layout. */
function askedStrip(model: Model, workspaceId: WorkspaceId): TabSetNode | null {
  const id = stripForNextTab.get(workspaceId)
  const node = id ? model.getNodeById(id) : undefined
  return node instanceof TabSetNode ? node : null
}

// A tab removed here is one the store already let go of. The model's own
// doAction does not reach the layout's close handler, so nothing closes twice.
function syncPaneTabs(model: Model, workspaceId: WorkspaceId): void {
  const store = useWorkspaceStore.getState()
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  const tabs = pane?.tabs ?? []
  const docks = store.appSettings.paneDocks
  // A project's tools start out in its right side, beside its Work tab.
  const ofProject = sideIsProjects(workspaceId)
  const nodes = paneTabNodes(model)
  for (const tab of tabs) {
    const label = paneTabLabel(tab)
    const node = nodes.get(tab.id)
    if (node) {
      if (node.getName() !== label) model.doAction(Actions.renameTab(node.getId(), label))
      continue
    }
    const strip = askedStrip(model, workspaceId)
    if (strip) model.doAction(Actions.addTab(paneTabJson(tab, label), strip.getId(), DockLocation.CENTER, -1, false))
    else {
      const usual = docks[tab.kind] ?? (ofProject ? 'beside' : DEFAULT_PANE_DOCKS[tab.kind])
      const dock = forSide.has(tab.id) && usual !== 'right' ? 'beside' : usual
      // The Work tab is the first of the side. A project keeps the order that its tools were in.
      dockTab(model, paneTabJson(tab, label), dock, false, tab.kind === 'work' && !ofProject ? 0 : -1)
    }
  }
  for (const tab of tabs) forSide.delete(tab.id)
  const open = new Set(tabs.map((tab) => tab.id))
  for (const [id, node] of nodes) if (!open.has(id)) model.doAction(Actions.deleteTab(node.getId()))
}

// A chat's first open file goes where open files were last docked, so files
// open beside the chat (or wherever the person put them) rather than over it.
setEditorGroupPlacer((model, json, select) =>
  dockTab(model, json, useWorkspaceStore.getState().appSettings.paneDocks.editor ?? DEFAULT_PANE_DOCKS.editor, select),
)

/** The tab or the strip that a change to the layout put in front; null for any other change. */
function nodeBroughtForward(model: Model, action: Action): string | null {
  const data = action.data as { tabNode?: string; tabsetNode?: string; select?: boolean }
  if (action.type === Actions.SELECT_TAB) return data.tabNode ?? null
  if (action.type === Actions.SET_ACTIVE_TABSET) return data.tabsetNode ?? null
  // The strip that a tab was added to is the active one. The action does not name the tab: most are added
  // without an id, an open file's among them, and the layout gives them one.
  if (action.type === Actions.ADD_TAB && data.select !== false) return model.getActiveTabset()?.getId() ?? null
  return null
}

/** The kind a tool tab's node is, for remembering where the person put it. */
function dockKindOfNode(workspaceId: WorkspaceId, node: TabNode): PaneDockKind | null {
  if (node.getComponent() === 'file-editor') return 'editor'
  const paneTabId = paneTabIdOfNode(node)
  if (!paneTabId) return null
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
  return pane?.tabs.find((tab) => tab.id === paneTabId)?.kind ?? null
}

export function usePaneTabDocking(
  workspaceId: WorkspaceId,
  model: Model | null,
): (model: Model, action: Action) => void {
  const paneState = useWorkspaceStore((s) => chatViewOfWorkspace(s, workspaceId)?.paneState)

  const reveal = useCallback(() => {
    if (!model) return
    const target = takePaneReveal(workspaceId)
    if (!target) return
    syncPaneTabs(model, workspaceId)
    const nodeId = paneTabNodeId(target)
    // A tool that is only ever open once was already somewhere else. The "+"
    // that asked for it brings it into its own strip.
    const strip = askedStrip(model, workspaceId)
    const node = model.getNodeById(nodeId)
    if (strip && node instanceof TabNode && node.getParent() !== strip)
      model.doAction(Actions.moveNode(nodeId, strip.getId(), DockLocation.CENTER, -1, true))
    revealNode(model, nodeId)
    followSelectedNode(workspaceId, model, nodeId)
  }, [model, workspaceId])

  // Every change to the tools, made before the next paint so a tool never
  // shows a frame without its tab.
  useLayoutEffect(() => {
    if (model) syncPaneTabs(model, workspaceId)
  }, [model, paneState, workspaceId])

  // A request to bring one forward; one made before this layout was drawn
  // is taken now.
  useEffect(() => {
    reveal()
    return subscribePaneReveal((id) => {
      if (id === workspaceId) reveal()
    })
  }, [reveal, workspaceId])

  // What the layout reports after each change: the slots may have moved, and
  // a tool the person dragged somewhere new teaches where its kind goes.
  return useCallback(
    (changed: Model, action: Action) => {
      notifyPaneSlotsMoved(workspaceId)
      const cameForward = nodeBroughtForward(changed, action)
      if (cameForward) followSelectedNode(workspaceId, changed, cameForward)
      if (action.type !== Actions.MOVE_NODE) return
      // A "+" brought it to its strip for this once. Only a drag teaches, or
      // one pick beside a chat would open Files over every chat.
      if (stripForNextTab.has(workspaceId)) return
      const node = changed.getNodeById(String((action.data as { fromNode?: unknown }).fromNode ?? ''))
      if (!(node instanceof TabNode)) return
      const kind = dockKindOfNode(workspaceId, node)
      if (!kind) return
      // Where a strip stands is known once the layout has laid it out.
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          if (!node.getParent()) return
          const dock = learnDockOfTab(changed, node)
          if (dock) useWorkspaceStore.getState().setPaneDock(kind, dock)
          notifyPaneSlotsMoved(workspaceId)
        }),
      )
    },
    [workspaceId],
  )
}

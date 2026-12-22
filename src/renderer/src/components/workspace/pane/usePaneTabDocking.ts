import { useCallback, useEffect, useLayoutEffect } from 'react'
import { Actions, DockLocation, TabNode, TabSetNode, type Action, type Model } from 'flexlayout-react'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { setEditorGroupPlacer } from '../../../utils/modelRegistry'
import type { PaneDockKind, WorkspaceId } from '../../../../../shared/workspace'
import { copy } from '../../../../../shared/copy'
import {
  AGENT_CARD_COMPONENT,
  AGENT_CARD_NODE_ID,
  DEFAULT_PANE_DOCKS,
  agentCardJson,
  dockTab,
  learnDockOfTab,
  paneTabIdOfNode,
  paneTabJson,
  paneTabNodeId,
  paneTabNodes,
} from './paneDock'
import { paneTabLabel } from './paneTabItem'
import { AGENT_CARD_REVEAL, subscribePaneReveal, takePaneReveal } from './paneReveal'
import { notifyPaneSlotsMoved } from './paneSlots'

// Keeps a chat's layout in step with its tool tabs. The store says which tools
// are open and what each holds; the layout says where each one is. A tool
// opened anywhere (a command, an agent, a row of the agent's summary) gets a
// tab where its kind is docked; a tool closed anywhere loses its tab; and the
// agent's summary has a tab while it is shown (`paneState.open`).

/**
 * Removes a tab the store already let go of. `hide` marks it so the layout's
 * close handler does not close it a second time (WorkspaceLayout's
 * `hideTabWithoutCleanupRef`).
 */
type RemoveQuietly = (model: Model, nodeId: string) => void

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

/** The strip a "+" asked for, while it is still in this layout. */
function askedStrip(model: Model, workspaceId: WorkspaceId): TabSetNode | null {
  const id = stripForNextTab.get(workspaceId)
  const node = id ? model.getNodeById(id) : undefined
  return node instanceof TabSetNode ? node : null
}

function syncPaneTabs(model: Model, workspaceId: WorkspaceId, removeQuietly: RemoveQuietly): void {
  const store = useWorkspaceStore.getState()
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  const tabs = pane?.tabs ?? []
  const docks = store.appSettings.paneDocks
  const nodes = paneTabNodes(model)
  for (const tab of tabs) {
    const label = paneTabLabel(tab)
    const node = nodes.get(tab.id)
    // A floating player is the page's place until it docks: its tab leaves
    // the layout, and comes back then.
    if (tab.floating) {
      if (node) removeQuietly(model, node.getId())
      continue
    }
    if (node) {
      if (node.getName() !== label) model.doAction(Actions.renameTab(node.getId(), label))
      continue
    }
    const strip = askedStrip(model, workspaceId)
    if (strip) model.doAction(Actions.addTab(paneTabJson(tab, label), strip.getId(), DockLocation.CENTER, -1, false))
    else dockTab(model, paneTabJson(tab, label), docks[tab.kind] ?? DEFAULT_PANE_DOCKS[tab.kind], false)
  }
  const open = new Set(tabs.map((tab) => tab.id))
  for (const [id, node] of nodes) if (!open.has(id)) removeQuietly(model, node.getId())

  const card = model.getNodeById(AGENT_CARD_NODE_ID)
  if (pane?.open && !card)
    dockTab(model, agentCardJson(copy.workspace.pane.paneDock.agent), docks.agent ?? DEFAULT_PANE_DOCKS.agent, false)
  else if (!pane?.open && card) removeQuietly(model, AGENT_CARD_NODE_ID)
}

function revealNode(model: Model, nodeId: string): void {
  const node = model.getNodeById(nodeId)
  if (!(node instanceof TabNode)) return
  const tabset = node.getParent()
  const maximised = model.getMaximizedTabset()
  if (maximised && maximised !== tabset) model.doAction(Actions.maximizeToggle(maximised.getId()))
  if (!node.isSelected()) model.doAction(Actions.selectTab(nodeId))
  else if (tabset instanceof TabSetNode && model.getActiveTabset() !== tabset)
    model.doAction(Actions.setActiveTabset(tabset.getId()))
}

// A chat's first open file goes where open files were last docked, so files
// open beside the chat (or wherever the person put them) rather than over it.
setEditorGroupPlacer((model, json, select) =>
  dockTab(model, json, useWorkspaceStore.getState().appSettings.paneDocks.editor ?? DEFAULT_PANE_DOCKS.editor, select),
)

/** The kind a tool tab's node is, for remembering where the person put it. */
function dockKindOfNode(workspaceId: WorkspaceId, node: TabNode): PaneDockKind | null {
  if (node.getComponent() === AGENT_CARD_COMPONENT) return 'agent'
  if (node.getComponent() === 'file-editor') return 'editor'
  const paneTabId = paneTabIdOfNode(node)
  if (!paneTabId) return null
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
  return pane?.tabs.find((tab) => tab.id === paneTabId)?.kind ?? null
}

export function usePaneTabDocking(
  workspaceId: WorkspaceId,
  model: Model | null,
  removeQuietly: RemoveQuietly,
): (model: Model, action: Action) => void {
  const paneState = useWorkspaceStore((s) => chatViewOfWorkspace(s, workspaceId)?.paneState)

  const reveal = useCallback(() => {
    if (!model) return
    const target = takePaneReveal(workspaceId)
    if (!target) return
    syncPaneTabs(model, workspaceId, removeQuietly)
    const nodeId = target === AGENT_CARD_REVEAL ? AGENT_CARD_NODE_ID : paneTabNodeId(target)
    // A tool that is only ever open once was already somewhere else. The "+"
    // that asked for it brings it into its own strip.
    const strip = askedStrip(model, workspaceId)
    const node = model.getNodeById(nodeId)
    if (strip && node instanceof TabNode && node.getParent() !== strip)
      model.doAction(Actions.moveNode(nodeId, strip.getId(), DockLocation.CENTER, -1, true))
    revealNode(model, nodeId)
  }, [model, removeQuietly, workspaceId])

  // Every change to the tools, made before the next paint so a tool never
  // shows a frame without its tab.
  useLayoutEffect(() => {
    if (model) syncPaneTabs(model, workspaceId, removeQuietly)
  }, [model, paneState, removeQuietly, workspaceId])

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

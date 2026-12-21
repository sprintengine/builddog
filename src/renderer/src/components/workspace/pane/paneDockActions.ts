import { Actions, TabNode, TabSetNode } from 'flexlayout-react'

import { getModel } from '../../../utils/modelRegistry'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../shared/workspace'
import { AGENT_CARD_COMPONENT, AGENT_CARD_NODE_ID, paneTabIdOfNode, paneTabNodeId } from './paneDock'
import { closePaneTabAndItsTerminal } from './paneTerminals'

/** The attribute a tool's layer carries: the pane tab it draws. */
export const PANE_TAB_LAYER_ATTRIBUTE = 'data-pane-tab-id'

/** The tool tab whose layer holds the keyboard, if one does. */
export function focusedPaneTabId(active: Element | null = document.activeElement): string | null {
  return active?.closest(`[${PANE_TAB_LAYER_ATTRIBUTE}]`)?.getAttribute(PANE_TAB_LAYER_ATTRIBUTE) ?? null
}

/**
 * Maximises the strip of the tool in front, or else of the agent's summary,
 * over the chat's whole layout, or puts it back. False when neither is in the
 * layout.
 */
export function maximisePaneTabStrip(workspaceId: WorkspaceId): boolean {
  const model = getModel(workspaceId)
  if (!model) return false
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
  const focused = focusedPaneTabId()
  const candidates = [
    focused ? paneTabNodeId(focused) : null,
    pane?.activeTabId ? paneTabNodeId(pane.activeTabId) : null,
    AGENT_CARD_NODE_ID,
  ]
  for (const id of candidates) {
    if (!id) continue
    const node = model.getNodeById(id)
    if (!(node instanceof TabNode)) continue
    const tabset = node.getParent()
    if (!(tabset instanceof TabSetNode)) continue
    model.doAction(Actions.maximizeToggle(tabset.getId()))
    return true
  }
  return false
}

/**
 * Makes the strip of the tool that holds the keyboard the layout's active
 * strip, so the layout's tab commands (next, previous, close) act on it. A
 * tool's layer is drawn outside the layout, so focus in it does not do this.
 */
export function activateFocusedPaneTabset(workspaceId: WorkspaceId): void {
  const focused = focusedPaneTabId()
  const model = focused ? getModel(workspaceId) : undefined
  const tabset = focused ? model?.getNodeById(paneTabNodeId(focused))?.getParent() : undefined
  if (model && tabset instanceof TabSetNode && model.getActiveTabset() !== tabset)
    model.doAction(Actions.setActiveTabset(tabset.getId()))
}

/**
 * Closes the tool, or the agent's summary, in front of the layout's active
 * strip the way its own X does, through the store: closing only its tab would
 * leave the tool open, and a terminal running, and the tab would come back.
 * False when what is in front is not a tool.
 */
export function closeActiveToolTab(workspaceId: WorkspaceId): boolean {
  const node = getModel(workspaceId)?.getActiveTabset()?.getSelectedNode()
  if (!(node instanceof TabNode)) return false
  if (node.getComponent() === AGENT_CARD_COMPONENT) {
    useWorkspaceStore.getState().setPaneOpen(workspaceId, false)
    return true
  }
  const paneTabId = paneTabIdOfNode(node)
  if (!paneTabId) return false
  const tab = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
    (candidate) => candidate.id === paneTabId,
  )
  if (tab) closePaneTabAndItsTerminal(workspaceId, tab)
  return true
}

import { Actions, TabNode, TabSetNode } from 'flexlayout-react'

import { getModel } from '../../../utils/modelRegistry'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../shared/workspace'
import { AGENT_CARD_NODE_ID, paneTabNodeId } from './paneDock'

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

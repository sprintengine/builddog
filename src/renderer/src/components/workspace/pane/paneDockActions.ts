import { Actions, TabNode, TabSetNode } from 'flexlayout-react'

import { getModel } from '../../../utils/modelRegistry'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../shared/workspace'
import { chatTabset, isConversationTab, paneTabIdOfNode, paneTabNodeId, revealNode } from './paneDock'
import { closePaneTabAndItsTerminal } from './paneTerminals'

/** The attribute a tool's layer carries: the pane tab it draws. */
export const PANE_TAB_LAYER_ATTRIBUTE = 'data-pane-tab-id'

/** The tool tab whose layer holds the keyboard, if one does. */
export function focusedPaneTabId(active: Element | null = document.activeElement): string | null {
  return active?.closest(`[${PANE_TAB_LAYER_ATTRIBUTE}]`)?.getAttribute(PANE_TAB_LAYER_ATTRIBUTE) ?? null
}

/**
 * Maximises the strip of the tool in front over the chat's whole layout, or
 * puts it back. False when no tool is in the layout.
 */
export function maximisePaneTabStrip(workspaceId: WorkspaceId): boolean {
  const model = getModel(workspaceId)
  if (!model) return false
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
  const focused = focusedPaneTabId()
  const candidates = [
    focused ? paneTabNodeId(focused) : null,
    pane?.activeTabId ? paneTabNodeId(pane.activeTabId) : null,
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
 * Closes the tool in front of the layout's active strip the way its own X
 * does, through the store: closing only its tab would leave the tool open, and a terminal running, and the tab would come back.
 * False when what is in front is not a tool.
 */
export function closeActiveToolTab(workspaceId: WorkspaceId): boolean {
  const node = getModel(workspaceId)?.getActiveTabset()?.getSelectedNode()
  if (!(node instanceof TabNode)) return false
  const paneTabId = paneTabIdOfNode(node)
  if (!paneTabId) return false
  const tab = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
    (candidate) => candidate.id === paneTabId,
  )
  if (tab) closePaneTabAndItsTerminal(workspaceId, tab)
  return true
}

/**
 * Brings a chat of the layout into view: the one the person was last on, or
 * else the first. False when the layout holds none.
 */
export function bringChatForward(workspaceId: WorkspaceId): boolean {
  const model = getModel(workspaceId)
  if (!model) return false
  const focused = useWorkspaceStore.getState().focusedAgentByWorkspaceId[workspaceId]
  const chats: TabNode[] = []
  model.visitNodes((node) => {
    if (isConversationTab(node)) chats.push(node)
  })
  const agentIdOf = (node: TabNode) => {
    const config = node.getConfig() as { agentId?: string; remoteAgentId?: string } | undefined
    return config?.agentId ?? config?.remoteAgentId ?? node.getId()
  }
  const chat = chats.find((node) => agentIdOf(node) === focused) ?? chats[0]
  if (!chat) return false
  revealNode(model, chat.getId())
  return true
}

/**
 * The strip of the chat that the person is on, brought out from behind a
 * maximised tool; null when the layout is not drawn. Its "+" is the one that
 * the keyboard opens (`pane.add`).
 */
export function showChatStrip(workspaceId: WorkspaceId): string | null {
  const model = getModel(workspaceId)
  if (!model) return null
  const active = model.getActiveTabset()
  const strip = active && isConversationTab(active.getSelectedNode()) ? active : chatTabset(model)
  if (!strip) return null
  const maximised = model.getMaximizedTabset()
  if (maximised && maximised !== strip) model.doAction(Actions.maximizeToggle(maximised.getId()))
  return strip.getId()
}

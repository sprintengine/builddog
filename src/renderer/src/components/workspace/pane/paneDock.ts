import { Actions, DockLocation, Model, TabNode, TabSetNode, type IJsonModel, type IJsonTabNode } from 'flexlayout-react'

import type { PaneDock, PaneDockKind, WorkspacePaneTab } from '../../../../../shared/workspace'
import { MESH_CONVERSATION_COMPONENT } from '../../../../../shared/tailnet-mesh'
import { NEW_AGENT_TAB_COMPONENT } from '../../../utils/modelRegistry'

// Where a tool tab goes in a chat's layout.
//
// Every tool (Files, Git, a browser, a terminal, a diff) is a tab of the one
// layout the chats and files are in, so it can be dragged to any edge, split
// beside anything, or stacked with anything. Opening one puts it where that kind of tool was last docked, in any chat (the person's
// `paneDocks` setting, learnt from their drags), or else where it starts out:
// Files and Git down the left, the terminal along the bottom, and everything
// else (open files too) in a column beside the chats.

/** A tool tab's node: its body is the workspace pane's layer over this slot (paneSlots.ts). */
export const PANE_TAB_COMPONENT = 'pane-tab'
/**
 * The tab that the agent's summary had before the Work tab said the same.
 * Layouts that were saved then still hold it.
 */
const RETIRED_AGENT_CARD_COMPONENT = 'agent-card'

export type PaneTabNodeConfig = { paneTabId: string }

export const DEFAULT_PANE_DOCKS: Record<PaneDockKind, PaneDock> = {
  files: 'left',
  git: 'left',
  editor: 'beside',
  terminal: 'bottom',
  browser: 'beside',
  diff: 'beside',
  document: 'beside',
  library: 'beside',
  extension: 'beside',
  work: 'beside',
  artifact: 'beside',
}

/** How much of the layout a new edge column takes. */
const EDGE_SHARE: Record<'left' | 'right' | 'bottom' | 'beside', number> = {
  left: 0.2,
  right: 0.22,
  bottom: 0.3,
  beside: 0.45,
}

export function paneTabNodeId(paneTabId: string): string {
  return `pane-${paneTabId}`
}

export function paneTabIdOfNode(node: TabNode): string | null {
  if (node.getComponent() !== PANE_TAB_COMPONENT) return null
  const config = node.getConfig() as Partial<PaneTabNodeConfig> | undefined
  return typeof config?.paneTabId === 'string' ? config.paneTabId : null
}

export function paneTabJson(tab: Pick<WorkspacePaneTab, 'id'>, name: string): IJsonTabNode {
  return {
    type: 'tab',
    id: paneTabNodeId(tab.id),
    name,
    component: PANE_TAB_COMPONENT,
    config: { paneTabId: tab.id } satisfies PaneTabNodeConfig,
  }
}

/**
 * A saved layout without the tabs that no chat has any more, or null when it
 * has none: the one that the agent's summary used to have, and one of a
 * sub-agent, which opens at the side of its chat. The layout's own delete takes the tab away, so a
 * strip that held nothing else goes with it and its neighbours take its room.
 */
export function layoutWithoutRetiredTabs(
  layout: IJsonModel,
  isSubagent: (agentId: string) => boolean = () => false,
): IJsonModel | null {
  const model = Model.fromJson(layout)
  const retired: string[] = []
  model.visitNodes((node) => {
    if (!(node instanceof TabNode)) return
    const { agentId } = (node.getConfig() ?? {}) as { agentId?: string }
    if (
      node.getComponent() === RETIRED_AGENT_CARD_COMPONENT ||
      (node.getComponent() === 'agent' && agentId !== undefined && isSubagent(agentId))
    )
      retired.push(node.getId())
  })
  if (retired.length === 0) return null
  for (const id of retired) model.doAction(Actions.deleteTab(id))
  return model.toJson()
}

/** The tab nodes of the tool tabs a layout holds, by their pane tab's id. */
export function paneTabNodes(model: Model): Map<string, TabNode> {
  const nodes = new Map<string, TabNode>()
  model.visitNodes((node) => {
    if (!(node instanceof TabNode)) return
    const id = paneTabIdOfNode(node)
    if (id) nodes.set(id, node)
  })
  return nodes
}

export function tabsets(model: Model): TabSetNode[] {
  const found: TabSetNode[] = []
  model.visitNodes((node) => {
    if (node instanceof TabSetNode) found.push(node)
  })
  return found
}

/** A tab that holds a conversation: a chat's own, or a chat of a paired machine. */
export function isConversationTab(node: unknown): node is TabNode {
  if (!(node instanceof TabNode)) return false
  const component = node.getComponent()
  return component === 'agent' || component === MESH_CONVERSATION_COMPONENT
}

function isChatTab(node: unknown): boolean {
  return isConversationTab(node) || (node instanceof TabNode && node.getComponent() === NEW_AGENT_TAB_COMPONENT)
}

/** The strip the chats are in: the one with the chat in front, else any with a chat, else any that is not a tool's. */
export function chatTabset(model: Model): TabSetNode | null {
  const all = tabsets(model)
  const withChat = all.filter((tabset) => tabset.getChildren().some(isChatTab))
  return (
    withChat.find((tabset) => isChatTab(tabset.getSelectedNode())) ??
    withChat[0] ??
    all.find((tabset) => dockOfConfig(tabset) === null) ??
    all[0] ??
    null
  )
}

/** Brings a tab to the front of its strip, and its strip out from behind a maximised one. */
export function revealNode(model: Model, nodeId: string): void {
  const node = model.getNodeById(nodeId)
  if (!(node instanceof TabNode)) return
  const tabset = node.getParent()
  const maximised = model.getMaximizedTabset()
  if (maximised && maximised !== tabset) model.doAction(Actions.maximizeToggle(maximised.getId()))
  if (!node.isSelected()) model.doAction(Actions.selectTab(nodeId))
  else if (tabset instanceof TabSetNode && model.getActiveTabset() !== tabset)
    model.doAction(Actions.setActiveTabset(tabset.getId()))
}

function dockOfConfig(tabset: TabSetNode): PaneDock | null {
  const config = tabset.getConfig() as { dock?: unknown } | undefined
  const dock = config?.dock
  return dock === 'left' || dock === 'right' || dock === 'bottom' || dock === 'beside' || dock === 'center'
    ? dock
    : null
}

/**
 * Where a strip stands, read off the layout: the place it was made for when
 * this module made it, or else where it is. A strip with a chat in it is the
 * chats' own (`center`). One against an edge and narrow beside the layout is
 * that edge's column; anything else stands beside the chats.
 */
export function dockOfTabset(model: Model, tabset: TabSetNode): PaneDock {
  if (tabset.getChildren().some(isChatTab)) return 'center'
  const configured = dockOfConfig(tabset)
  if (configured) return configured
  const root = model.getRootRow()?.getRect()
  const rect = tabset.getRect()
  if (!root || root.width < 1 || rect.width < 1) return 'beside'
  const narrow = rect.width < root.width * 0.45
  if (narrow && rect.x <= root.x + 1) return 'left'
  if (narrow && rect.x + rect.width >= root.x + root.width - 1) return 'right'
  if (rect.y > root.y + 1 && rect.y + rect.height >= root.y + root.height - 1 && rect.height < root.height * 0.5)
    return 'bottom'
  return 'beside'
}

function findTabsetForDock(model: Model, dock: PaneDock): TabSetNode | null {
  if (dock === 'center') return chatTabset(model)
  return tabsets(model).find((tabset) => dockOfTabset(model, tabset) === dock) ?? null
}

/**
 * Gives a strip this module just made its share: of the whole row for an edge
 * column, or of the chats' column for one beside the chats, which it was split
 * from.
 */
function settleNewTabset(
  model: Model,
  tabset: TabSetNode,
  dock: Exclude<PaneDock, 'center'>,
  splitFrom: TabSetNode | null,
  splitWeight: number,
): void {
  const share = EDGE_SHARE[dock]
  const attributes: Record<string, unknown> = {}
  if (dock === 'beside' && splitFrom && splitFrom.getParent() === tabset.getParent()) {
    // The chats' weight from before the split: the layout halves it when it
    // splits, and the two halves would then take less than the chats had.
    const weight = splitWeight
    attributes.weight = weight * share
    model.doAction(Actions.updateNodeAttributes(splitFrom.getId(), { weight: weight * (1 - share) }))
  } else {
    const row = tabset.getParent()
    const siblings = row ? row.getChildren().filter((child) => child !== tabset) : []
    const others = siblings.reduce((sum, child) => sum + ((child as TabSetNode).getWeight?.() ?? 0), 0)
    if (others > 0) attributes.weight = (others * share) / (1 - share)
  }
  model.doAction(Actions.updateNodeAttributes(tabset.getId(), attributes))
}

/**
 * Adds a tool's tab to the layout at `dock`: into the strip already there, or
 * a new one made for it. `index` is its place in the strip, the end for none.
 * Returns whether it went in.
 */
export function dockTab(model: Model, json: IJsonTabNode, dock: PaneDock, select: boolean, index = -1): boolean {
  // The layout answers with the tab that it added. Looking it up by `json.id`
  // would miss an open file's tab, which has no id until the layout gives it one.
  const add = (toNodeId: string, location: DockLocation): unknown =>
    model.doAction(Actions.addTab(json, toNodeId, location, index, select))
  // A strip that is made for the tab is made with its place. The layout tells
  // its listeners of the tab before `doAction` returns, and they ask which side
  // the strip is on while it still has no size to be placed by.
  const addInNewStrip = (toNodeId: string, location: DockLocation): unknown => {
    model.setOnCreateTabSet(() => ({ config: { dock } }))
    try {
      return add(toNodeId, location)
    } finally {
      model.setOnCreateTabSet(() => ({}))
    }
  }
  const existing = findTabsetForDock(model, dock)
  if (existing) return add(existing.getId(), DockLocation.CENTER) instanceof TabNode
  const root = model.getRootRow()
  if (!root) return false
  const chats = chatTabset(model)
  const chatsWeight = chats?.getWeight() ?? 0
  let node: unknown
  if (dock === 'center') {
    if (!chats) return false
    node = add(chats.getId(), DockLocation.CENTER)
  } else if (dock === 'beside') {
    // Beside the chats, so a page or a diff sits next to the conversation
    // about it rather than across the window from it.
    node = addInNewStrip((chats ?? root).getId(), DockLocation.RIGHT)
  } else {
    const location = dock === 'left' ? DockLocation.LEFT : dock === 'right' ? DockLocation.RIGHT : DockLocation.BOTTOM
    node = addInNewStrip(root.getId(), location)
  }
  if (!(node instanceof TabNode)) return false
  const tabset = node.getParent()
  if (dock !== 'center' && tabset instanceof TabSetNode) settleNewTabset(model, tabset, dock, chats, chatsWeight)
  return true
}

/**
 * The place a tab now stands, after the person dragged it: stamped on a strip
 * the drag made, so the next tool of the same kind finds it.
 */
export function learnDockOfTab(model: Model, node: TabNode): PaneDock | null {
  const tabset = node.getParent()
  if (!(tabset instanceof TabSetNode)) return null
  const dock = dockOfTabset(model, tabset)
  if (dock !== 'center' && dockOfConfig(tabset) !== dock) {
    model.doAction(Actions.updateNodeAttributes(tabset.getId(), { config: { ...tabset.getConfig(), dock } }))
  }
  return dock
}

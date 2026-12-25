import { Actions, DockLocation, Model, TabNode, TabSetNode, type IJsonModel, type IJsonTabNode } from 'flexlayout-react'
import { basename, isPathOrChild, pathSeparatorFor } from './paths'
import { requestAgentReveal, setAgentRevealApplier, takeAgentReveal } from './pendingAgentReveals'
import {
  isMeshConversationPane,
  parseMeshConversationSessionId,
  meshConversationTab,
  type MeshConversationPaneSpec,
} from '../../../shared/tailnet-mesh'
import { copy } from '../../../shared/copy'

export type AgentTabRevealTarget = {
  workspaceId: string
  agentId: string
  name?: string
  // Tab config to write alongside the reveal (the live `sessionId` a caller
  // already resolved). Only the mounted-model path carries it; the fallback
  // through the persisted layout seeds a plain tab, which reattaches from the
  // AgentState instead.
  config?: Record<string, unknown>
}
export type AgentTabRevealWorkspace = {
  id: string
  layoutModel: IJsonModel
  agents: Record<string, { name?: string }>
}
export type AgentTabRevealPorts = {
  getWorkspace(workspaceId: string): AgentTabRevealWorkspace | null
  setActiveWorkspace(workspaceId: string): void
  updateLayout(workspaceId: string, layoutModel: IJsonModel): void
}

// Ephemeral registry of live flexlayout Model instances, keyed by workspace id.
// Lets components outside of WorkspaceLayout (e.g. the workspace action bar)
// dispatch actions to the active workspace's layout without prop-drilling.
const models = new Map<string, Model>()

// The main layout's root row. flexlayout keeps one row per layout (the main one
// plus any sublayouts); every workspace model has the main one, so its absence
// is a corrupt model rather than a state to handle.
function rootRowId(model: Model): string {
  const row = model.getRootRow()
  // not-copy: every layout model has a root row, so only a programming mistake can raise this.
  if (!row) throw new Error('The layout model has no root row.')
  return row.getId()
}

export function registerModel(workspaceId: string, model: Model): void {
  models.set(workspaceId, model)
}

export function unregisterModel(workspaceId: string): void {
  models.delete(workspaceId)
}

export function getModel(workspaceId: string): Model | undefined {
  return models.get(workspaceId)
}

// How each drawn layout takes a whole new arrangement. A layout is built from
// the store once, when it is first drawn, so a layout that changes shape
// altogether (a template applied to an open chat) is handed to the drawn
// layout, which swaps its model for one built from it.
const swaps = new Map<string, (layout: IJsonModel) => void>()

/** Set by the drawn layout of `workspaceId`; returns the unsetter. */
export function registerLayoutSwap(workspaceId: string, swap: (layout: IJsonModel) => void): () => void {
  swaps.set(workspaceId, swap)
  return () => {
    if (swaps.get(workspaceId) === swap) swaps.delete(workspaceId)
  }
}

/** Puts `layout` in place of the drawn layout of `workspaceId`. False when it is not drawn. */
export function swapLayout(workspaceId: string, layout: IJsonModel): boolean {
  const swap = swaps.get(workspaceId)
  if (!swap) return false
  swap(layout)
  return true
}

function tabsWhere(model: Model, matches: (tab: TabNode) => boolean): TabNode[] {
  const tabs: TabNode[] = []
  model.visitNodes((node) => {
    if (node instanceof TabNode && matches(node)) tabs.push(node)
  })
  return tabs
}

function firstTabWhere(model: Model, matches: (tab: TabNode) => boolean): TabNode | null {
  return tabsWhere(model, matches)[0] ?? null
}

function isAgentTab(agentId: string): (tab: TabNode) => boolean {
  return (tab) =>
    tab.getComponent() === 'agent' && (tab.getConfig() as { agentId?: string } | undefined)?.agentId === agentId
}

function isComponentTab(component: string): (tab: TabNode) => boolean {
  return (tab) => tab.getComponent() === component
}

/** Brings the first matching tab of a drawn layout to the front. False when there is none. */
function focusTabWhere(workspaceId: string, matches: (tab: TabNode) => boolean): boolean {
  const model = models.get(workspaceId)
  const tab = model ? firstTabWhere(model, matches) : null
  if (!model || !tab) return false
  model.doAction(Actions.selectTab(tab.getId()))
  return true
}

/** Closes every matching tab of a drawn layout. False when there is none. */
function removeTabsWhere(workspaceId: string, matches: (tab: TabNode) => boolean): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const tabIds = tabsWhere(model, matches).map((tab) => tab.getId())
  tabIds.forEach((tabId) => model.doAction(Actions.deleteTab(tabId)))
  return tabIds.length > 0
}

export function focusAgentTab(workspaceId: string, agentId: string): boolean {
  return focusTabWhere(workspaceId, isAgentTab(agentId))
}

function firstTabset(model: Model): TabSetNode | null {
  let targetTabset: TabSetNode | null = null
  model.visitNodes((node) => {
    if (!targetTabset && node instanceof TabSetNode) targetTabset = node
  })
  return targetTabset
}

// Resolves the tabset that should host a new content tab (terminal, agent,
// editor): the active tabset, otherwise the first one. Returns null when the
// layout has no tabset, so callers dock a fresh column on the right edge.
function activeContentTabset(model: Model): TabSetNode | null {
  return model.getActiveTabset() ?? firstTabset(model)
}

function agentTileLocation(targetTabset: TabSetNode): DockLocation {
  const rect = targetTabset.getRect()
  if (rect.width > 0 && rect.height > 0 && rect.height > rect.width) {
    return DockLocation.BOTTOM
  }
  return DockLocation.RIGHT
}

function agentTabNode(agentId: string, name: string, config?: Record<string, unknown>) {
  return {
    type: 'tab',
    name,
    component: 'agent',
    config: { agentId, ...config },
  }
}

/**
 * Bring an agent's tab to the front of a layer, added when the layout has
 * none, whether or not a record here keeps the agent (another machine's chat,
 * opened by its address). A layer not mounted yet gets it when it mounts
 * (`pendingAgentReveals.ts`, applied by `consumePendingAgentReveal`).
 */
export function revealAgentTabOnMount(workspaceId: string, agentId: string, name: string, viewKey?: string): void {
  requestAgentReveal(workspaceId, agentId, name, viewKey)
}

setAgentRevealApplier((layerId, agentId, name) => focusOrAddAgentTab(layerId, agentId, name))

/** Apply a reveal that waited for this layer's model, latched by its id or its view's key. */
export function consumePendingAgentReveal(workspaceId: string, viewKey?: string): void {
  const reveal = takeAgentReveal(workspaceId, viewKey)
  if (reveal) focusOrAddAgentTab(workspaceId, reveal.agentId, reveal.name)
}

export function addAgentTabTiled(
  workspaceId: string,
  agentId: string,
  name: string,
  config?: Record<string, unknown>,
  // The fifth arg to Actions.addNode is `select`: true foregrounds the new tab,
  // false docks it in place without stealing focus. An automatic launch passes
  // false so a background agent never yanks you off what you were reading.
  select = true,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false

  // Tile beside the active content; with no tabset at all, dock a fresh agent
  // column on the RIGHT edge of the root.
  const targetTabset = activeContentTabset(model)
  if (!targetTabset) {
    model.doAction(
      Actions.addNode(agentTabNode(agentId, name, config), rootRowId(model), DockLocation.RIGHT, -1, select),
    )
    return true
  }

  model.doAction(
    Actions.addNode(
      agentTabNode(agentId, name, config),
      targetTabset.getId(),
      agentTileLocation(targetTabset),
      -1,
      select,
    ),
  )
  return true
}

/**
 * Open an agent's tab right after another agent's, in that agent's strip, and
 * bring it to the front: a chat forked from another sits next to the one it
 * came from rather than wherever the active strip happens to be. Returns false
 * when that agent has no tab in a strip here; the caller docks the new tab the
 * ordinary way.
 */
export function addAgentTabAfter(
  workspaceId: string,
  agentId: string,
  name: string,
  afterAgentId: string,
  config?: Record<string, unknown>,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const after = firstTabWhere(model, isAgentTab(afterAgentId))
  const tabset = after?.getParent()
  if (!after || !(tabset instanceof TabSetNode)) return false
  const index = tabset.getChildren().indexOf(after)
  model.doAction(
    Actions.addNode(agentTabNode(agentId, name, config), tabset.getId(), DockLocation.CENTER, index + 1, true),
  )
  return true
}

/**
 * A pane onto a chat on a paired machine, opened in the tab after the pane
 * onto `after`, another chat of the same machine: where a fork made over there
 * opens here, as a local fork opens after its chat (forkFromHere.tsx). False
 * when the workspace's layout is not mounted or holds no pane onto `after`.
 */
export function addMeshConversationTabAfter(
  workspaceId: string,
  pane: MeshConversationPaneSpec,
  after: { connectionId: string; remoteWorkspaceId: string; remoteAgentId: string },
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const found = firstTabWhere(model, (tab) => {
    if (!isMeshConversationPane(tab.getComponent())) return false
    const config = tab.getConfig() as Partial<Record<'connectionId' | 'remoteWorkspaceId' | 'remoteAgentId', unknown>>
    return (
      config?.connectionId === after.connectionId &&
      config.remoteWorkspaceId === after.remoteWorkspaceId &&
      config.remoteAgentId === after.remoteAgentId
    )
  })
  const tabset = found?.getParent()
  if (!found || !(tabset instanceof TabSetNode)) return false
  const index = tabset.getChildren().indexOf(found)
  model.doAction(
    Actions.addNode(
      { type: 'tab', ...meshConversationTab(pane) },
      tabset.getId(),
      DockLocation.CENTER,
      index + 1,
      true,
    ),
  )
  return true
}

export function focusOrAddAgentTab(
  workspaceId: string,
  agentId: string,
  name: string,
  config?: Record<string, unknown>,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const tab = firstTabWhere(model, isAgentTab(agentId))
  if (!tab) return addAgentTabTiled(workspaceId, agentId, name, config)

  const tabId = tab.getId()
  const existingConfig = tab.getConfig() as Record<string, unknown> | undefined
  model.doAction(Actions.selectTab(tabId))
  if (tab.getName() !== name) model.doAction(Actions.renameTab(tabId, name))
  if (config) model.doAction(Actions.updateNodeAttributes(tabId, { config: { ...existingConfig, ...config, agentId } }))
  return true
}

export function revealAgentTab(target: AgentTabRevealTarget, ports: AgentTabRevealPorts): boolean {
  const workspace = ports.getWorkspace(target.workspaceId)
  const agent = workspace?.agents[target.agentId]
  if (!workspace || !agent) return false

  const name = target.name?.trim() || agent.name || target.agentId
  ports.setActiveWorkspace(workspace.id)
  if (focusOrAddAgentTab(workspace.id, target.agentId, name, target.config)) return true

  try {
    ports.updateLayout(workspace.id, ensureAgentTabInLayoutModel(workspace.layoutModel, target.agentId, name))
    return true
  } catch {
    return false
  }
}

export function removeAgentTab(workspaceId: string, agentId: string): boolean {
  return removeTabsWhere(workspaceId, isAgentTab(agentId))
}

/**
 * A mounted layout with no tab yet takes one tab per agent, in order, in one
 * tabset, the first in front: what a first mount seeds (`layoutSeededFromAgents`)
 * for agents that became known after it. False when the layout is not
 * mounted, already holds a tab, or there is no agent.
 */
export function seedAgentTabs(workspaceId: string, agents: readonly { agentId: string; name: string }[]): boolean {
  const model = models.get(workspaceId)
  const [first, ...rest] = agents
  if (!model || !first) return false
  const holdsTab = firstTabWhere(model, () => true) !== null
  if (holdsTab || !addAgentTabTiled(workspaceId, first.agentId, first.name)) return false
  const tabset = activeContentTabset(model)
  if (!tabset) return true
  for (const agent of rest)
    model.doAction(
      Actions.addNode(agentTabNode(agent.agentId, agent.name), tabset.getId(), DockLocation.CENTER, -1, false),
    )
  return true
}

/**
 * A layout with no tab yet (a view the registry made empty, for a chat that
 * had none: an SSH machine's or a WSL distribution's chat opened here first),
 * seeded with one tab per agent its record already has, in the record's
 * order, so the chat opens on its conversations rather than on New chat.
 * Null when the layout already holds a tab or the record has no agent.
 */
export function layoutSeededFromAgents(
  layoutModel: IJsonModel,
  agents: Readonly<Record<string, { name?: string }>>,
): IJsonModel | null {
  const entries = Object.entries(agents)
  if (entries.length === 0 || layoutHoldsTab(layoutModel.layout)) return null
  let layout = layoutModel
  for (const [agentId, agent] of entries) layout = ensureAgentTabInLayoutModel(layout, agentId, agent.name || agentId)
  return layout
}

/**
 * A view at a paired desktop's address from the time its chat stood in an
 * attached record here holds tabs onto that chat as panes following it
 * (`MESH_CONVERSATION_COMPONENT`). The chat is the view's own now, so each
 * such tab becomes the chat's agent tab, `{ component: 'agent', config:
 * { agentId } }`, keeping its id, name and place. A tab onto another chat is
 * left as it is. Null when there is nothing to heal, so a second run changes
 * nothing.
 */
export function layoutHealedOwnChatTabs(
  layoutModel: IJsonModel,
  chat: { connectionId: string; chatId: string },
): IJsonModel | null {
  let healed = false
  const heal = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    const record = node as { type?: unknown; component?: unknown; config?: unknown; children?: unknown }
    if (record.type === 'tab' && typeof record.component === 'string' && isMeshConversationPane(record.component)) {
      const config = (record.config ?? {}) as Partial<
        Record<'connectionId' | 'remoteWorkspaceId' | 'remoteAgentId' | 'remoteSessionId', unknown>
      >
      const session =
        typeof config.remoteSessionId === 'string' ? parseMeshConversationSessionId(config.remoteSessionId) : null
      const chatId = typeof config.remoteWorkspaceId === 'string' ? config.remoteWorkspaceId : session?.workspaceId
      const agentId = typeof config.remoteAgentId === 'string' ? config.remoteAgentId : session?.agentId
      if (config.connectionId === chat.connectionId && chatId === chat.chatId && agentId) {
        healed = true
        return { ...record, component: 'agent', config: { agentId } }
      }
      return node
    }
    if (Array.isArray(record.children)) return { ...record, children: record.children.map(heal) }
    return node
  }
  const layout = heal(layoutModel.layout) as IJsonModel['layout']
  const borders = layoutModel.borders?.map((border) => heal(border)) as IJsonModel['borders']
  if (!healed) return null
  return { ...layoutModel, layout, ...(borders ? { borders } : {}) }
}

function layoutHoldsTab(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const record = node as { type?: unknown; children?: unknown }
  return record.type === 'tab' || (Array.isArray(record.children) && record.children.some(layoutHoldsTab))
}

export function ensureAgentTabInLayoutModel(layoutModel: IJsonModel, agentId: string, name: string): IJsonModel {
  const model = Model.fromJson(layoutModel)

  const tab = firstTabWhere(model, isAgentTab(agentId))
  if (tab) {
    if (tab.getName() !== name) model.doAction(Actions.renameTab(tab.getId(), name))
    model.doAction(Actions.selectTab(tab.getId()))
    return model.toJson()
  }

  // Tile beside the active content; fall back to a fresh column on the RIGHT
  // edge of the root when there is no tabset.
  const targetTabset = activeContentTabset(model)
  if (targetTabset) {
    model.doAction(
      Actions.addNode(agentTabNode(agentId, name), targetTabset.getId(), agentTileLocation(targetTabset), -1, true),
    )
  } else {
    model.doAction(Actions.addNode(agentTabNode(agentId, name), rootRowId(model), DockLocation.RIGHT, -1, true))
  }

  return model.toJson()
}

// The tabset of the first tab, in layout order, of one of these components.
function firstTabsetHolding(model: Model, components: readonly string[]): TabSetNode | null {
  for (const tab of tabsWhere(model, (node) => components.includes(node.getComponent() ?? ''))) {
    const parent = tab.getParent()
    if (parent instanceof TabSetNode) return parent
  }
  return null
}

const EDITOR_SURFACES = ['file-editor', 'editor']

function firstEditorSurfaceTabset(model: Model): TabSetNode | null {
  const active = model.getActiveTabset()
  const activeHoldsEditor = active
    ?.getChildren()
    .some((child) => child instanceof TabNode && EDITOR_SURFACES.includes(child.getComponent() ?? ''))
  return active && activeHoldsEditor ? active : firstTabsetHolding(model, EDITOR_SURFACES)
}

type EditorGroupPlacer = (model: Model, tabJson: IJsonTabNode, select: boolean) => boolean
let placeEditorGroup: EditorGroupPlacer | null = null

/**
 * Sets where the first open file of a chat goes: where the person last docked
 * open files (the workspace pane's docking, which knows their settings).
 */
export function setEditorGroupPlacer(place: EditorGroupPlacer): void {
  placeEditorGroup = place
}

function addEditorSurfaceNode(model: Model, tabJson: IJsonTabNode, select = true): boolean {
  const editorTabset = firstEditorSurfaceTabset(model)
  if (editorTabset) {
    model.doAction(Actions.addNode(tabJson, editorTabset.getId(), DockLocation.CENTER, -1, select))
    return true
  }
  if (placeEditorGroup?.(model, tabJson, select)) return true

  const terminalHost = firstTabsetHolding(model, ['agent', 'terminal'])
  if (terminalHost) {
    model.doAction(Actions.addNode(tabJson, terminalHost.getId(), DockLocation.LEFT, -1, select))
    return true
  }

  const target = activeContentTabset(model)
  if (!target) return false
  model.doAction(Actions.addNode(tabJson, target.getId(), DockLocation.CENTER, -1, select))
  return true
}

function terminalTabJson(terminalId: string, name: string) {
  return { type: 'tab', name, component: 'terminal', config: { terminalId } }
}

// ──────────────────────────────────────────────────────────────────────────
// The new-agent tab. The tab-strip "+" opens the tab an agent will
// run in, holding the launch surface until something spawns; the spawn then
// RETYPES that same node rather than closing it and opening an agent tab. Same
// node means same tabset, same position, same size — the pane the person is
// looking at becomes the terminal instead of one appearing somewhere else.
// ──────────────────────────────────────────────────────────────────────────

export const NEW_AGENT_TAB_COMPONENT = 'new-agent'

/**
 * Open a new-agent tab as a sibling in the strip whose "+" was clicked
 * (`hostTabsetId`). CENTER, not tiled: the "+" sits on a panel and means a
 * new tab in that panel, not a split beside or below it. Without a host (empty
 * workspace floor, or a caller that does not know the strip), the active
 * content tabset is used; a fresh right-hand column is only created when the
 * layout has no tabset.
 *
 * The tab is named for the agent that will run in it, decided here rather than
 * at spawn: a tab called "New agent" that becomes "Atlas" changes identity
 * under the person reading it, and every other terminal in the strip has had a
 * name from the moment it opened. The name rides the tab's own config so the
 * launch adopts it instead of drawing a second one.
 *
 * Returns the new tab's id, which the caller holds to retype it on spawn.
 */
export function addNewAgentTab(workspaceId: string, agentName: string, hostTabsetId?: string): string | null {
  const model = models.get(workspaceId)
  if (!model) return null

  const tabId = `new-agent-${Math.random().toString(36).slice(2, 10)}`
  const tabJson = {
    type: 'tab',
    id: tabId,
    name: agentName,
    component: NEW_AGENT_TAB_COMPONENT,
    config: { agentName },
  }

  const targetTabset = resolveNewAgentHostTabset(model, hostTabsetId)
  model.doAction(
    targetTabset
      ? Actions.addNode(tabJson, targetTabset.getId(), DockLocation.CENTER, -1, true)
      : Actions.addNode(tabJson, rootRowId(model), DockLocation.RIGHT, -1, true),
  )
  return tabId
}

// The strip the "+" sits on, when that id still names a tabset; otherwise the
// active content tabset.
function resolveNewAgentHostTabset(model: Model, hostTabsetId?: string): TabSetNode | null {
  if (hostTabsetId) {
    const node = model.getNodeById(hostTabsetId)
    if (node instanceof TabSetNode) return node
  }
  return activeContentTabset(model)
}

/**
 * Turn a new-agent tab into the agent's terminal in place: same node, retyped
 * to the `agent` component, renamed, and given the agent id its panel reads.
 *
 * Returns false when the tab is gone (closed while the composer was open) or is
 * not a new-agent tab, which the caller treats as "dock one the ordinary way"
 * rather than as an error.
 */
export function convertNewAgentTabToAgent(
  workspaceId: string,
  tabId: string,
  agentId: string,
  name: string,
  config?: Record<string, unknown>,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const node = model.getNodeById(tabId)
  if (!(node instanceof TabNode) || node.getComponent() !== NEW_AGENT_TAB_COMPONENT) return false

  model.doAction(
    Actions.updateNodeAttributes(tabId, {
      name,
      component: 'agent',
      config: { agentId, ...config },
    }),
  )
  model.doAction(Actions.selectTab(tabId))
  return true
}

/**
 * The same conversion for the composer's Terminal row, which opens a shell rather
 * than an agent. Same node, same reason: the pane the person is looking at
 * becomes the thing they asked for.
 */
export function convertNewAgentTabToTerminal(
  workspaceId: string,
  tabId: string,
  terminalId: string,
  name = copy.utils.modelRegistry.terminal,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const node = model.getNodeById(tabId)
  if (!(node instanceof TabNode) || node.getComponent() !== NEW_AGENT_TAB_COMPONENT) return false

  model.doAction(Actions.updateNodeAttributes(tabId, { name, component: 'terminal', config: { terminalId } }))
  model.doAction(Actions.selectTab(tabId))
  return true
}

/** Close a new-agent tab that was never launched from. Nothing else to undo. */
export function removeNewAgentTab(workspaceId: string, tabId: string): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const node = model.getNodeById(tabId)
  if (!(node instanceof TabNode) || node.getComponent() !== NEW_AGENT_TAB_COMPONENT) return false
  model.doAction(Actions.deleteTab(tabId))
  return true
}

// Places a new terminal tab in the layout. Stacks into an existing terminal
// tabset when one exists so multiple terminals share a tab strip; otherwise the
// active tabset is used.
export function addTerminalTab(
  workspaceId: string,
  terminalId: string,
  name = copy.utils.modelRegistry.terminal,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false

  const tabJson = terminalTabJson(terminalId, name)

  const existingTerminalTabset = firstTabsetHolding(model, ['terminal'])
  if (existingTerminalTabset) {
    model.doAction(Actions.addNode(tabJson, existingTerminalTabset.getId(), DockLocation.CENTER, -1, true))
    return true
  }

  // No terminal tabset yet: dock into the active content tabset, or, when there
  // is none, a fresh column on the RIGHT edge of the root.
  const targetTabset = activeContentTabset(model)
  if (targetTabset) {
    model.doAction(Actions.addNode(tabJson, targetTabset.getId(), DockLocation.CENTER, -1, true))
    return true
  }

  model.doAction(Actions.addNode(tabJson, rootRowId(model), DockLocation.RIGHT, -1, true))
  return true
}

export function focusOrAddTerminalTab(
  workspaceId: string,
  terminalId: string,
  name = copy.utils.modelRegistry.terminal,
): boolean {
  const isTerminal = (tab: TabNode): boolean =>
    tab.getComponent() === 'terminal' &&
    ((tab.getConfig() as { terminalId?: string } | undefined)?.terminalId ?? tab.getId()) === terminalId
  return focusTabWhere(workspaceId, isTerminal) || addTerminalTab(workspaceId, terminalId, name)
}

function fileTabId(filePath: string): string {
  return `file-editor:${encodeURIComponent(filePath)}`
}

function getFileTabPath(node: TabNode): string | null {
  if (node.getComponent() !== 'file-editor') return null
  const config = node.getConfig() as { filePath?: string } | undefined
  return typeof config?.filePath === 'string' ? config.filePath : null
}

function remapPath(path: string, fromPath: string, toPath: string): string {
  if (path === fromPath) return toPath
  const separator = pathSeparatorFor(fromPath)
  const prefix = `${fromPath}${separator}`
  return path.startsWith(prefix) ? `${toPath}${path.slice(fromPath.length)}` : path
}

export function focusFileTab(workspaceId: string, filePath: string): boolean {
  return focusTabWhere(workspaceId, (tab) => getFileTabPath(tab) === filePath)
}

export function remapFileTabsForPath(workspaceId: string, fromPath: string, toPath: string): boolean {
  const model = models.get(workspaceId)
  if (!model) return false

  const tabs = tabsWhere(model, (tab) => {
    const filePath = getFileTabPath(tab)
    return filePath !== null && isPathOrChild(filePath, fromPath)
  })
  for (const tab of tabs) {
    const config = tab.getConfig() as { filePath: string }
    const filePath = remapPath(config.filePath, fromPath, toPath)
    model.doAction(Actions.updateNodeAttributes(tab.getId(), { config: { ...config, filePath } }))
    model.doAction(Actions.renameTab(tab.getId(), basename(filePath)))
  }
  return tabs.length > 0
}

export function removeFileTabsForPath(workspaceId: string, path: string): boolean {
  return removeTabsWhere(workspaceId, (tab) => {
    const filePath = getFileTabPath(tab)
    return filePath !== null && isPathOrChild(filePath, path)
  })
}

export function focusOrAddFileTab(
  workspaceId: string,
  filePath: string,
  name: string,
  // `select: false` adds (or leaves) the tab behind the current one: an agent's
  // reveal while the person is typing must not swap the file under the cursor.
  options: { select?: boolean } = {},
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const select = options.select !== false

  const tab = firstTabWhere(model, (node) => getFileTabPath(node) === filePath)
  if (tab) {
    if (tab.getName() !== name) model.doAction(Actions.renameTab(tab.getId(), name))
    if (select) model.doAction(Actions.selectTab(tab.getId()))
    return true
  }

  return addEditorSurfaceNode(
    model,
    {
      type: 'tab',
      id: fileTabId(filePath),
      name,
      component: 'file-editor',
      enableClose: true,
      config: { filePath },
    },
    select,
  )
}

function gitConflictTabId(repoRoot: string, filePath: string): string {
  return `git-conflict:${encodeURIComponent(repoRoot)}:${encodeURIComponent(filePath)}`
}

function isGitConflictTab(repoRoot: string, filePath: string): (tab: TabNode) => boolean {
  return (tab) => {
    if (tab.getComponent() !== 'git-conflict') return false
    const config = tab.getConfig() as { repoRoot?: string; filePath?: string } | undefined
    return config?.repoRoot === repoRoot && config.filePath === filePath
  }
}

export function focusOrAddGitConflictTab(
  workspaceId: string,
  repoRoot: string,
  filePath: string,
  name: string,
): boolean {
  const model = models.get(workspaceId)
  if (!model) return false

  if (focusTabWhere(workspaceId, isGitConflictTab(repoRoot, filePath))) return true

  const targetTabset = activeContentTabset(model)
  if (!targetTabset) return false

  model.doAction(
    Actions.addNode(
      {
        type: 'tab',
        id: gitConflictTabId(repoRoot, filePath),
        name,
        component: 'git-conflict',
        config: { repoRoot, filePath },
      },
      targetTabset.getId(),
      DockLocation.CENTER,
      -1,
      true,
    ),
  )
  return true
}

/** Close the resolver tab for one conflicted file, once there is nothing left in it to resolve. */
export function removeGitConflictTab(workspaceId: string, repoRoot: string, filePath: string): boolean {
  return removeTabsWhere(workspaceId, isGitConflictTab(repoRoot, filePath))
}

export function focusComponentTab(workspaceId: string, component: string): boolean {
  return focusTabWhere(workspaceId, isComponentTab(component))
}

export function hasComponentTab(workspaceId: string, component: string): boolean {
  const model = models.get(workspaceId)
  return model !== undefined && firstTabWhere(model, isComponentTab(component)) !== null
}

type JsonLayoutNode = {
  type?: string
  component?: string
  children?: JsonLayoutNode[]
  // Tabset-only: `selected` is the index of the visible tab, `active` marks the
  // one tabset the user is driving (flexlayout allows exactly one).
  selected?: number
  active?: boolean
  config?: { agentId?: string; sessionId?: string; terminalId?: string }
}

/**
 * What `pick` makes of the visible tab of each tabset, in document order:
 * `active` is the one in the tabset the user is driving.
 */
function visibleTabsIn<T>(
  model: IJsonModel | undefined | null,
  pick: (tab: JsonLayoutNode) => T | null,
): { active: T | null; visible: T[] } {
  const visible: T[] = []
  let active: T | null = null
  const visit = (node: JsonLayoutNode | undefined): void => {
    if (!node || active) return
    if (node.type !== 'tabset') {
      node.children?.forEach(visit)
      return
    }
    const tab = node.children?.[node.selected ?? 0]
    const picked = tab?.type === 'tab' ? pick(tab) : null
    if (!picked) return
    visible.push(picked)
    if (node.active) active = picked
  }
  visit((model as { layout?: JsonLayoutNode } | null | undefined)?.layout)
  return { active, visible }
}

/** The agent whose terminal is on screen, and the live session behind it. */
export type FocusedAgentTab = {
  agentId: string
  /** The tab's own session id; null when the agent has not launched one yet. */
  sessionId: string | null
}

/**
 * Which agent a workspace-scoped surface is talking about.
 *
 * Derived from the persisted `workspace.layoutModel` rather than the live Model
 * so it is reactive: `onModelChange` writes the JSON on every layout mutation,
 * selecting a tab included, and the live Model exposes no listener API. A pane
 * that read the Model directly would answer once and then go stale the moment
 * the user switched tabs.
 *
 * The active agent tabset wins. When an auxiliary pane is active, a still-
 * visible previous agent wins; this is what lets an aside keep acting on the
 * content beside it after the user clicks inside the aside. With neither, the
 * first visible agent tab in document order stands in.
 */
export function focusedAgentTabInLayout(
  model: IJsonModel | undefined | null,
  previous: FocusedAgentTab | null = null,
): FocusedAgentTab | null {
  const { active, visible } = visibleTabsIn(model, (tab): FocusedAgentTab | null =>
    tab.component === 'agent' && tab.config?.agentId
      ? { agentId: tab.config.agentId, sessionId: tab.config.sessionId ?? null }
      : null,
  )
  const remembered = previous && visible.find((candidate) => candidate.agentId === previous.agentId)
  return active ?? remembered ?? visible[0] ?? null
}

/** A terminal-bearing tab that is actually on screen: an agent pane or a plain terminal. */
export type VisibleTerminalTab = { kind: 'agent'; agentId: string } | { kind: 'terminal'; terminalId: string }

/**
 * The terminal a workspace is showing right now, or null when none is visible.
 *
 * Only ever reports a tab the user can SEE: a tabset's `selected` index, never a
 * buried sibling. That distinction is the whole point — every mounted xterm calls
 * `term.focus()` when it opens, including the ones stacked behind the visible tab,
 * and focusing a hidden textarea is a no-op that drops focus to `<body>`. So the
 * last terminal to mount wins the race and usually loses the focus. A caller that
 * wants focus to land has to name the visible one.
 *
 * Prefers the tabset flexlayout marks `active` (the one the user is driving), then
 * falls back to the first visible terminal in document order — which is what makes
 * a freshly-opened workspace, where no tabset is active yet, still answer.
 */
export function visibleTerminalTabInLayout(model: IJsonModel | undefined | null): VisibleTerminalTab | null {
  const { active, visible } = visibleTabsIn(model, (tab): VisibleTerminalTab | null => {
    if (tab.component === 'agent' && tab.config?.agentId) return { kind: 'agent', agentId: tab.config.agentId }
    if (tab.component === 'terminal' && tab.config?.terminalId)
      return { kind: 'terminal', terminalId: tab.config.terminalId }
    return null
  })
  return active ?? visible[0] ?? null
}

export function removeComponentTab(workspaceId: string, component: string): boolean {
  return removeTabsWhere(workspaceId, isComponentTab(component))
}

export function toggleComponentTab(workspaceId: string, component: string, name: string): boolean {
  if (hasComponentTab(workspaceId, component)) {
    return removeComponentTab(workspaceId, component)
  }
  return focusOrAddComponentTab(workspaceId, component, name)
}

// The Editor panel toggle (also the command-palette/menu route). The Editor
// keeps its document tab strip. Toggling removes the standalone 'editor'
// welcome tab (open files — the 'file-editor' tabs — are closed from their own
// strip); when no welcome tab is open it reveals the editor surface without
// stacking a second one: it focuses an existing open file, else docks a fresh
// welcome editor beside the terminals.
export function toggleEditorTab(workspaceId: string, name: string): boolean {
  const component = 'editor'
  if (hasComponentTab(workspaceId, component)) {
    return removeComponentTab(workspaceId, component)
  }

  // Files already open — reveal that surface rather than adding a 2nd welcome
  // tab the user would then have to close.
  if (focusComponentTab(workspaceId, 'file-editor')) return true

  const model = models.get(workspaceId)
  if (!model) return false

  // No editor surface at all. Sit the document area to the left of the
  // terminals/agents instead of stacking into the currently active terminal
  // tabset.
  return addEditorSurfaceNode(model, { type: 'tab', name, component })
}

export function focusOrAddComponentTab(workspaceId: string, component: string, name: string): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  if (focusComponentTab(workspaceId, component)) return true

  const targetTabset = activeContentTabset(model)
  if (!targetTabset) return false

  model.doAction(Actions.addNode({ type: 'tab', name, component }, targetTabset.getId(), DockLocation.CENTER, -1, true))
  return true
}

export type CrossWorkspaceTabSpec = {
  component: string
  name: string
  config: Record<string, unknown> | null
  className: string | null
}

export function extractTabSpec(workspaceId: string, tabId: string): CrossWorkspaceTabSpec | null {
  const model = models.get(workspaceId)
  if (!model) return null
  const node = model.getNodeById(tabId)
  if (!(node instanceof TabNode)) return null

  const rawConfig = node.getConfig()
  return {
    component: node.getComponent() ?? '',
    name: node.getName(),
    config: rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : null,
    className: node.getClassName() ?? null,
  }
}

export function removeTab(workspaceId: string, tabId: string, options?: { preserveRuntime?: boolean }): boolean {
  const model = models.get(workspaceId)
  if (!model) return false
  const node = model.getNodeById(tabId)
  if (!(node instanceof TabNode)) return false
  const action = Actions.deleteTab(tabId)
  if (options?.preserveRuntime) {
    const actionData = action.data as Record<string, unknown>
    actionData.__builddogPreserveRuntime = true
  }
  model.doAction(action)
  return true
}

function buildTabJson(spec: CrossWorkspaceTabSpec): Record<string, unknown> {
  const tabJson: Record<string, unknown> = {
    type: 'tab',
    name: spec.name,
    component: spec.component,
  }
  if (spec.config) tabJson.config = spec.config
  if (spec.className) tabJson.className = spec.className
  return tabJson
}

// Adds a tab as a new tabset docked on the right edge of the workspace's root,
// producing a side-by-side tile. Used for cross-workspace tab moves where the
// caller has chosen "tile, don't stack" semantics.
export function addTabAsNewColumn(workspaceId: string, spec: CrossWorkspaceTabSpec): boolean {
  const model = models.get(workspaceId)
  if (!model) return false

  model.doAction(
    Actions.addNode(
      buildTabJson(spec) as Parameters<typeof Actions.addNode>[0],
      rootRowId(model),
      DockLocation.RIGHT,
      -1,
      true,
    ),
  )
  return true
}

// Mutates a persisted IJsonModel to append a new tabset (containing the given
// tab) as a sibling of the existing root layout, producing a side-by-side
// tile. Used when the destination workspace's live flexlayout Model is not
// mounted (so we cannot dispatch addNode); the next mount will pick up the
// new tab from this JSON.
export function appendTabAsNewColumnInJson(layoutModel: IJsonModel, spec: CrossWorkspaceTabSpec): IJsonModel {
  const tabJson = buildTabJson(spec)
  const root = layoutModel.layout
  const newTabset = { type: 'tabset', weight: 50, children: [tabJson] }

  if (root && root.type === 'row') {
    const existingChildren = Array.isArray(root.children) ? root.children : []
    return {
      ...layoutModel,
      layout: {
        ...root,
        children: [...existingChildren, newTabset],
      } as IJsonModel['layout'],
    }
  }

  return {
    ...layoutModel,
    layout: {
      type: 'row',
      children: [root, newTabset],
    } as IJsonModel['layout'],
  }
}

export function buildSingleTabLayoutModel(spec: CrossWorkspaceTabSpec): IJsonModel {
  return {
    global: { tabSetEnableDrop: true, tabEnableClose: true },
    borders: [],
    layout: {
      type: 'row',
      children: [
        {
          type: 'tabset',
          weight: 100,
          children: [buildTabJson(spec)],
        },
      ],
    } as IJsonModel['layout'],
  }
}

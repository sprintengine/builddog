import {
  Actions,
  Model as LayoutModel,
  RowNode,
  TabNode,
  TabSetNode,
  type IJsonModel,
  type IJsonRowNode,
  type IJsonTabNode,
  type IJsonTabSetNode,
  type Model,
} from 'flexlayout-react'

import {
  CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID,
  type ChatLayoutRow,
  type ChatLayoutStrip,
  type ChatLayoutTemplate,
  type ChatLayoutTool,
  type PaneDock,
  type WorkspacePaneTabKind,
} from '../../../../../shared/workspace'
import { copy } from '../../../../../shared/copy'
import { MESH_CONVERSATION_COMPONENT } from '../../../../../shared/tailnet-mesh'
import { NEW_AGENT_TAB_COMPONENT } from '../../../utils/modelRegistry'
import {
  AGENT_CARD_COMPONENT,
  PANE_TAB_COMPONENT,
  agentCardJson,
  chatTabset,
  dockOfTabset,
  paneTabIdOfNode,
  paneTabJson,
} from './paneDock'

// Layout templates: a chat's layout kept so that a new chat can open with it.
//
// A template holds the arrangement and the kinds of tool, never what a tool
// shows: no open file, terminal session, page address or chat. So it is the
// layout with each tool's tab replaced by its kind, and the strip that holds
// the chats marked. Making a new chat from one opens a fresh tool of each
// kind through the store and puts its tab where the template says
// (`layoutOfTemplate`). Saving one reads the live layout back into that form
// (`layoutTemplateOfModel`).

const words = copy.workspace.pane.layoutTemplates

/** A tool that a template opens as a tab of the pane: every one but the agent's summary. */
export type LayoutTemplatePaneTool = Exclude<ChatLayoutTool, 'agent'>

const PANE_TOOLS: ReadonlySet<WorkspacePaneTabKind> = new Set<LayoutTemplatePaneTool>([
  'files',
  'git',
  'library',
  'terminal',
  'browser',
])

function isPaneTool(kind: WorkspacePaneTabKind | undefined): kind is LayoutTemplatePaneTool {
  return kind !== undefined && PANE_TOOLS.has(kind)
}

const CHATS: ChatLayoutStrip = { type: 'tabset', chats: true, tools: [] }
/** Beside the chats, where a chat's open files go; a strip only while it holds some. */
const OPEN_FILES: ChatLayoutStrip = { type: 'tabset', weight: 36, dock: 'beside', editor: true, tools: [] }

/**
 * The templates that ship with the app, which cannot be renamed or deleted.
 * Their sizes are the ones that `dockTab` gives a tool that is opened on its
 * own, so a template's Files is as wide as Files opened by hand. Each that
 * has Files puts a chat's open files beside the chats.
 */
export const PREBUILT_LAYOUT_TEMPLATES: readonly ChatLayoutTemplate[] = [
  {
    id: CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID,
    name: words.conversationOnly,
    layout: { type: 'row', children: [{ ...CHATS, weight: 100 }] },
  },
  {
    id: 'files-left',
    name: words.filesOnTheLeft,
    layout: {
      type: 'row',
      children: [{ type: 'tabset', weight: 20, dock: 'left', tools: ['files'] }, { ...CHATS, weight: 80 }, OPEN_FILES],
    },
  },
  {
    id: 'files-terminal',
    name: words.filesAndTerminal,
    // The terminal runs the full width under everything, so the root row
    // holds one column: the row of Files and the chats, then the terminal.
    layout: {
      type: 'row',
      children: [
        {
          type: 'row',
          weight: 100,
          children: [
            {
              type: 'row',
              weight: 70,
              children: [
                { type: 'tabset', weight: 20, dock: 'left', tools: ['files'] },
                { ...CHATS, weight: 80 },
                OPEN_FILES,
              ],
            },
            { type: 'tabset', weight: 30, dock: 'bottom', tools: ['terminal'] },
          ],
        },
      ],
    },
  },
  {
    id: 'files-browser-terminal',
    name: words.filesBrowserAndTerminal,
    layout: {
      type: 'row',
      children: [
        {
          type: 'row',
          weight: 100,
          children: [
            {
              type: 'row',
              weight: 70,
              children: [
                { type: 'tabset', weight: 20, dock: 'left', tools: ['files'] },
                { ...CHATS, weight: 44 },
                { type: 'tabset', weight: 36, dock: 'beside', editor: true, tools: ['browser'] },
              ],
            },
            { type: 'tabset', weight: 30, dock: 'bottom', tools: ['terminal'] },
          ],
        },
      ],
    },
  },
]

const PREBUILT_IDS: ReadonlySet<string> = new Set(PREBUILT_LAYOUT_TEMPLATES.map((template) => template.id))

export function isPrebuiltLayoutTemplate(id: string): boolean {
  return PREBUILT_IDS.has(id)
}

/** What New chat offers, in its order: the templates that ship with the app, then the saved ones. */
export function layoutTemplateChoices(saved: readonly ChatLayoutTemplate[]): readonly ChatLayoutTemplate[] {
  return [...PREBUILT_LAYOUT_TEMPLATES, ...saved]
}

/** The template at `id`, or Conversation only for an id that names none any more. */
export function layoutTemplateById(id: string, saved: readonly ChatLayoutTemplate[]): ChatLayoutTemplate {
  return (
    PREBUILT_LAYOUT_TEMPLATES.find((template) => template.id === id) ??
    saved.find((template) => template.id === id) ??
    PREBUILT_LAYOUT_TEMPLATES[0]!
  )
}

/**
 * The layout that a chat started on the template at `id` opens with, as a
 * schedule or another machine keeps it; null for Conversation only, which
 * opens no tools.
 */
export function openLayoutOfTemplate(id: string, saved: readonly ChatLayoutTemplate[]): ChatLayoutRow | null {
  const template = layoutTemplateById(id, saved)
  return template.id === CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID ? null : template.layout
}

// ── Saving ─────────────────────────────────────────────────────────────────

function toolOfNode(node: TabNode, kindOf: (paneTabId: string) => WorkspacePaneTabKind | undefined) {
  if (node.getComponent() === AGENT_CARD_COMPONENT) return 'agent' as const
  const paneTabId = paneTabIdOfNode(node)
  const kind = paneTabId ? kindOf(paneTabId) : undefined
  return isPaneTool(kind) ? kind : null
}

function weightOf(node: RowNode | TabSetNode): { weight?: number } {
  const weight = node.getWeight()
  return Number.isFinite(weight) && weight > 0 ? { weight } : {}
}

/** Whether a tab is an open file's, which a layout puts where its open files go. */
function isOpenFileTab(node: TabNode): boolean {
  return node.getComponent() === OPEN_FILE_COMPONENT
}

const OPEN_FILE_COMPONENT = 'file-editor'

/**
 * A chat's layout as a template: its rows and strips with their sizes, each
 * strip's tools by kind, the strip that holds the chats, and the strip where
 * its open files are (`editor`), the first one that has any. What a template
 * cannot open fresh is left out: open files, an agent's own terminal, a
 * Document, an extension's panel and a Diff. A strip left with nothing goes,
 * and so does a row left with nothing.
 *
 * `kindOf` reads the kind of a tool's tab from the store, by its id.
 */
export function layoutTemplateOfModel(
  model: Model,
  kindOf: (paneTabId: string) => WorkspacePaneTabKind | undefined,
): ChatLayoutRow {
  const chats = chatTabset(model)
  let editor: TabSetNode | null = null
  model.visitNodes((node) => {
    if (!editor && node instanceof TabNode && isOpenFileTab(node) && node.getParent() instanceof TabSetNode)
      editor = node.getParent() as TabSetNode
  })
  const single = new Set<ChatLayoutTool>()
  let sawChats = false
  const stripOf = (tabset: TabSetNode): ChatLayoutStrip | null => {
    const isChats = tabset === chats
    const isEditor = tabset === editor
    const tools: ChatLayoutTool[] = []
    let selected: number | undefined
    tabset.getChildren().forEach((child, index) => {
      if (!(child instanceof TabNode)) return
      const tool = toolOfNode(child, kindOf)
      if (!tool) return
      if (tool !== 'terminal' && tool !== 'browser') {
        if (single.has(tool)) return
        single.add(tool)
      }
      if (index === tabset.getSelected()) selected = tools.length
      tools.push(tool)
    })
    if (!isChats && !isEditor && tools.length === 0) return null
    if (isChats) sawChats = true
    const dock: PaneDock | null = isChats ? null : dockOfTabset(model, tabset)
    return {
      type: 'tabset',
      ...weightOf(tabset),
      ...(dock && dock !== 'center' ? { dock } : {}),
      ...(isChats ? { chats: true as const } : {}),
      ...(isEditor ? { editor: true as const } : {}),
      tools,
      ...(selected !== undefined && selected > 0 ? { selected } : {}),
    }
  }
  const rowOf = (row: RowNode): ChatLayoutRow | null => {
    const children: ChatLayoutRow['children'] = []
    for (const child of row.getChildren()) {
      const node = child instanceof TabSetNode ? stripOf(child) : child instanceof RowNode ? rowOf(child) : null
      if (node) children.push(node)
    }
    return children.length > 0 ? { type: 'row', ...weightOf(row), children } : null
  }
  const root = model.getRootRow()
  const layout = (root ? rowOf(root) : null) ?? { type: 'row', children: [] }
  // A layout with no strip at all still has a place for the chat.
  if (!sawChats) layout.children.unshift({ ...CHATS })
  return layout
}

function templateTools(layout: ChatLayoutRow): ChatLayoutTool[] {
  const tools: ChatLayoutTool[] = []
  const walk = (node: ChatLayoutRow | ChatLayoutStrip) => {
    if (node.type === 'row') node.children.forEach(walk)
    else for (const tool of node.tools) if (!tools.includes(tool)) tools.push(tool)
  }
  walk(layout)
  return tools
}

/**
 * The name a new template is offered: its tools in words, as the templates
 * that ship with the app are named, numbered past any name already taken.
 */
export function defaultLayoutTemplateName(layout: ChatLayoutRow, taken: readonly string[]): string {
  const tools = templateTools(layout)
  const base = tools.length > 0 ? words.list(tools.map((tool) => words.tools[tool])) : words.conversationOnly
  const takenNames = new Set(taken.map((name) => name.toLowerCase()))
  if (!takenNames.has(base.toLowerCase())) return base
  for (let count = 2; ; count += 1) {
    const numbered = words.numbered(base, count)
    if (!takenNames.has(numbered.toLowerCase())) return numbered
  }
}

// ── Applying ───────────────────────────────────────────────────────────────

/** A tool that `layoutOfTemplate` asked for, as the store opened it: its pane tab's id and its tab's name. */
export type OpenedLayoutTool = { id: string; name: string }

/** Every tab a layout holds, in order: the chat's own tabs, when it is a new chat's. */
function tabsOf(node: IJsonRowNode | IJsonTabSetNode): IJsonTabNode[] {
  const tabs: IJsonTabNode[] = []
  for (const child of node.children ?? []) {
    if (child.type === 'tab') tabs.push(child as IJsonTabNode)
    else if ('children' in child) tabs.push(...tabsOf(child as IJsonRowNode))
  }
  return tabs
}

/**
 * `current`, a new chat's layout, rearranged as `template` says. The chat's
 * own tabs go in the template's chats strip, in front, and each tool is
 * opened by `open` and its tab put in its strip. `openFiles`, the tabs of the
 * chat's open files, go in front in the strip where the template puts open
 * files, when it has one. A tool that `open` does not open (a browser that a
 * managed policy turns off) is left out, and a strip or row left empty goes.
 * Answers the layout, whether the agent's summary is in it, which the caller
 * shows (`paneState.open`), and whether the open files have a place in it.
 */
export function layoutOfTemplate(
  current: IJsonModel,
  template: ChatLayoutRow,
  open: (tool: LayoutTemplatePaneTool) => OpenedLayoutTool | null,
  agentName: string,
  openFiles: readonly IJsonTabNode[] = [],
): { model: IJsonModel; agentCard: boolean; openFilesPlaced: boolean } {
  const chatTabs = tabsOf(current.layout)
  const opened = new Set<string>()
  let agentCard = false
  let openFilesPlaced = false
  const stripOf = (strip: ChatLayoutStrip): IJsonTabSetNode | null => {
    const children: IJsonTabNode[] = strip.chats ? [...chatTabs] : []
    if (strip.editor && !openFilesPlaced) {
      openFilesPlaced = true
      children.push(...openFiles)
    }
    const toolsFrom = children.length
    for (const tool of strip.tools) {
      if (tool === 'agent') {
        if (agentCard) continue
        agentCard = true
        children.push(agentCardJson(agentName))
        continue
      }
      const tab = open(tool)
      // The store answers the same tab for a second Files: it stands in one place.
      if (!tab || opened.has(tab.id)) continue
      opened.add(tab.id)
      children.push(paneTabJson({ id: tab.id }, tab.name))
    }
    if (children.length === 0) return null
    // A chat, or else an open file, stays in front of the tools that share its strip.
    const selected = toolsFrom > 0 ? 0 : Math.min(strip.selected ?? 0, children.length - 1)
    return {
      type: 'tabset',
      ...(strip.weight !== undefined ? { weight: strip.weight } : {}),
      ...(strip.dock ? { config: { dock: strip.dock } } : {}),
      ...(selected > 0 ? { selected } : {}),
      ...(strip.chats ? { active: true } : {}),
      children,
    }
  }
  const rowOf = (row: ChatLayoutRow): IJsonRowNode | null => {
    const children: (IJsonRowNode | IJsonTabSetNode)[] = []
    for (const child of row.children) {
      const node = child.type === 'row' ? rowOf(child) : stripOf(child)
      if (node) children.push(node)
    }
    return children.length > 0
      ? { type: 'row', ...(row.weight !== undefined ? { weight: row.weight } : {}), children }
      : null
  }
  const layout = rowOf(template)
  if (!layout) return { model: current, agentCard: false, openFilesPlaced: false }
  return { model: { ...current, layout }, agentCard, openFilesPlaced: openFilesPlaced && openFiles.length > 0 }
}

// ── Applying to an open chat ───────────────────────────────────────────────

/** The tools that a template opens as tabs of the pane, in its order, each as often as it names it. */
export function templatePaneTools(template: ChatLayoutRow): LayoutTemplatePaneTool[] {
  const tools: LayoutTemplatePaneTool[] = []
  const walk = (node: ChatLayoutRow | ChatLayoutStrip) => {
    if (node.type === 'row') node.children.forEach(walk)
    else for (const tool of node.tools) if (tool !== 'agent') tools.push(tool)
  }
  walk(template)
  return tools
}

/** Whether a template has a place for a chat's open files; with none, putting it on a chat closes them. */
export function templatePlacesOpenFiles(template: ChatLayoutRow): boolean {
  const places = (node: ChatLayoutRow | ChatLayoutStrip): boolean =>
    node.type === 'row' ? node.children.some(places) : node.editor === true
  return places(template)
}

// The tabs that stand in the chats' strip: a chat's own, a chat of another
// machine, New chat's tab and an agent's terminal.
const CHAT_COMPONENTS: ReadonlySet<string> = new Set([
  'agent',
  'terminal',
  NEW_AGENT_TAB_COMPONENT,
  MESH_CONVERSATION_COMPONENT,
])

/**
 * An open chat's layout, `model`, rearranged as `template` says, for the
 * whole layout to be swapped for it. The chat's tabs go in the template's
 * chats strip, with the one in front still in front. Each of the template's
 * tools is the tab that `tool` answers for it, which is a tool that the chat
 * already has where it can be, so a terminal keeps its shell. The chat's open
 * files, and any other tab that is not a tool, go where the template puts
 * open files. A template with no place for them leaves them out, and answers
 * them (`closed`) for the caller to close. A tool's tab that the template does
 * not place is left out too: the caller closes it, or the layout docks it
 * again where its kind goes.
 */
export function openChatLayoutOfTemplate(
  model: Model,
  template: ChatLayoutRow,
  tool: (kind: LayoutTemplatePaneTool) => OpenedLayoutTool | null,
  agentName: string,
): { model: IJsonModel; agentCard: boolean; closed: IJsonTabNode[] } {
  const chatTabs: IJsonTabNode[] = []
  const files: IJsonTabNode[] = []
  model.visitNodes((node) => {
    if (!(node instanceof TabNode)) return
    const component = node.getComponent() ?? ''
    if (component === PANE_TAB_COMPONENT || component === AGENT_CARD_COMPONENT) return
    ;(CHAT_COMPONENTS.has(component) ? chatTabs : files).push(node.toJson() as IJsonTabNode)
  })
  const front = chatTabset(model)?.getSelectedNode()
  const chatsOnly: IJsonModel = {
    ...model.toJson(),
    layout: { type: 'row', children: [{ type: 'tabset', children: chatTabs }] },
  }
  const laidOut = layoutOfTemplate(chatsOnly, template, tool, agentName, files)
  const next = LayoutModel.fromJson(laidOut.model)
  if (front instanceof TabNode && next.getNodeById(front.getId())) next.doAction(Actions.selectTab(front.getId()))
  return { model: next.toJson(), agentCard: laidOut.agentCard, closed: laidOut.openFilesPlaced ? [] : files }
}

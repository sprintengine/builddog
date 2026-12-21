// A chat's layout as a template keeps it: which strips there are, where they
// stand, their sizes, and which kinds of tool sit in each. It holds no open
// file, terminal session, page address or chat, so it means the same on every
// desktop that reads it.
//
// It travels with a chat that was started to open on one: a schedule keeps
// the layout that its runs open with (`schedules.ts`), a new chat is asked for
// with it (`conversation.create`), and the chat's machine lists it beside the
// chat (`workspaces.list`), so that the window that first makes a view of
// the chat lays it out on it. The phone draws no layouts and passes it over.

/**
 * The tools that a chat layout can open. Each opens fresh: Files, Git and the
 * Library as they always open, a terminal with a new shell, a browser on a
 * blank page, and the agent's summary (`agent`).
 */
export type StudioChatLayoutTool = 'files' | 'git' | 'library' | 'terminal' | 'browser' | 'agent'

/**
 * Where a strip stands: a column at the layout's left or right edge, a row
 * along its bottom, a column next to the chats (`beside`), or in among them,
 * as one more tab of their strip (`center`).
 */
export type StudioChatLayoutDock = 'left' | 'right' | 'bottom' | 'beside' | 'center'

/**
 * A strip of a chat layout: the tools in it, in order, and which of them is
 * in front. The one strip that holds the chats has `chats`; the chat's own tab
 * goes there, ahead of any tools that share the strip. At most one strip has
 * `editor`: the place where the chat's open files go when the layout is put
 * on a chat that has some. A strip with no tools stands only while it holds
 * them, and a reader that does not know the mark passes it over.
 */
export type StudioChatLayoutStrip = {
  type: 'tabset'
  weight?: number
  /** Where the strip stands, as a strip that a tool was docked into remembers it. */
  dock?: StudioChatLayoutDock
  chats?: true
  editor?: true
  tools: StudioChatLayoutTool[]
  /** The tool in front, by its place in `tools`. */
  selected?: number
}

/** A row of a chat layout. Rows nest as the layout's rows do, so they turn the same way. */
export type StudioChatLayoutRow = {
  type: 'row'
  weight?: number
  children: (StudioChatLayoutRow | StudioChatLayoutStrip)[]
}

const TOOLS: ReadonlySet<string> = new Set<StudioChatLayoutTool>([
  'files',
  'git',
  'library',
  'terminal',
  'browser',
  'agent',
])
const DOCKS: ReadonlySet<string> = new Set<StudioChatLayoutDock>(['left', 'right', 'bottom', 'beside', 'center'])
// The tools that a chat opens at most once. A second one in a layout would be
// the same tab, so it cannot stand in a second place.
const SINGLE_TOOLS: ReadonlySet<StudioChatLayoutTool> = new Set<StudioChatLayoutTool>([
  'files',
  'git',
  'library',
  'agent',
])
// As many tools as a chat can have open.
const MAX_TOOLS = 24
const MAX_DEPTH = 8

/**
 * The most that a layout may take as JSON. A layout that a person saved from
 * a chat is a few hundred bytes. This holds the most that one chat in a list
 * can carry, whatever nesting a layout was sent with.
 */
export const STUDIO_CHAT_LAYOUT_MAX_BYTES = 4096

type Walk = { chatStrips: number; editor: boolean; tools: number; single: Set<StudioChatLayoutTool> }

function weightOf(value: unknown): { weight?: number } {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? { weight: value } : {}
}

function stripOf(raw: Record<string, unknown>, walk: Walk): StudioChatLayoutStrip | null {
  if (!Array.isArray(raw.tools)) return null
  const tools: StudioChatLayoutTool[] = []
  for (const tool of raw.tools) {
    if (typeof tool !== 'string' || !TOOLS.has(tool)) continue
    if (walk.tools >= MAX_TOOLS) break
    const kind = tool as StudioChatLayoutTool
    if (SINGLE_TOOLS.has(kind)) {
      if (walk.single.has(kind)) continue
      walk.single.add(kind)
    }
    tools.push(kind)
    walk.tools += 1
  }
  const chats = raw.chats === true
  const editor = raw.editor === true && !walk.editor
  // A strip with nothing to open, and no place for open files, would be an empty strip in every chat.
  if (!chats && !editor && tools.length === 0) return null
  if (chats) walk.chatStrips += 1
  if (editor) walk.editor = true
  const selected = raw.selected
  return {
    type: 'tabset',
    ...weightOf(raw.weight),
    ...(typeof raw.dock === 'string' && DOCKS.has(raw.dock) ? { dock: raw.dock as StudioChatLayoutDock } : {}),
    ...(chats ? { chats: true as const } : {}),
    ...(editor ? { editor: true as const } : {}),
    tools,
    ...(typeof selected === 'number' && Number.isInteger(selected) && selected > 0 && selected < tools.length
      ? { selected }
      : {}),
  }
}

function rowOf(value: unknown, depth: number, walk: Walk): StudioChatLayoutRow | null {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return null
  const raw = value as Record<string, unknown>
  if (raw.type !== 'row' || !Array.isArray(raw.children)) return null
  const children: StudioChatLayoutRow['children'] = []
  for (const child of raw.children) {
    if (!child || typeof child !== 'object') continue
    const node =
      (child as { type?: unknown }).type === 'tabset'
        ? stripOf(child as Record<string, unknown>, walk)
        : rowOf(child, depth + 1, walk)
    if (node) children.push(node)
  }
  if (children.length === 0) return null
  return { type: 'row', ...weightOf(raw.weight), children }
}

/**
 * A chat layout, or null when it is not one: its root is a row, exactly one
 * strip holds the chats, and it takes no more than
 * `STUDIO_CHAT_LAYOUT_MAX_BYTES` as JSON. A tool of a kind this build does not
 * know, a second copy of a tool that a chat opens once, and a strip or row
 * left with nothing in it are dropped.
 */
export function parseStudioChatLayout(value: unknown): StudioChatLayoutRow | null {
  const walk: Walk = { chatStrips: 0, editor: false, tools: 0, single: new Set() }
  const layout = rowOf(value, 0, walk)
  if (!layout || walk.chatStrips !== 1) return null
  return JSON.stringify(layout).length <= STUDIO_CHAT_LAYOUT_MAX_BYTES ? layout : null
}

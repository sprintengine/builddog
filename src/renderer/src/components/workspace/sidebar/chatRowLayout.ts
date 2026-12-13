// The chat row's layout: which pieces a row draws, on which line, in which
// order (owner request 2026-12-13).
//
// It replaces the two settings that came before it, a row style ('full' or
// 'line') and, for one-line rows, what showed before the title. The complaint
// that ended them: on a one-line row the project's name sat before the title
// and took the room, so the title was cut to a few letters. A person now
// builds their own rows in Settings ▸ Sidebar, from the presets below or
// piece by piece.
//
// Pure, so the store can validate a stored value with it and the sidebar can
// work out each row's lines once per layout rather than once per row.

/**
 * One thing a row can draw.
 *
 * - `icon`: the project's folder icon in its colour, or the dashed icon of a
 *   chat with no project.
 * - `project`: the project's name.
 * - `machine`: the mark of the machine a chat runs on, for a chat that is not
 *   on this computer.
 * - `title`: the chat's title. Every layout has it.
 * - `status`: the working dots while an agent works, the time once it stops,
 *   and the other states the seat says. It always sits at the end of its line,
 *   and a person may leave it out: a working row keeps its weight and a row
 *   that wants them keeps its tint, so the list can still be read.
 * - `agents`: a line for each agent and terminal in the chat, with their
 *   branch, diff and pull request marks. It is several lines itself, so it is
 *   only ever a line of its own, and the last one.
 */
export type ChatRowPiece = 'icon' | 'project' | 'machine' | 'title' | 'status' | 'agents'

/** The lines of a row, top to bottom: one to three of them. */
export type ChatRowLayout = { lines: ChatRowPiece[][] }

export const CHAT_ROW_PIECES: readonly ChatRowPiece[] = ['icon', 'project', 'machine', 'title', 'status', 'agents']

export const CHAT_ROW_MAX_LINES = 3

export type ChatRowPreset = 'oneLine' | 'twoLines' | 'titleFirst'

// The machine leads the project's line rather than trailing it: that is where
// the two-line row has drawn it since 2026-11-07, in the folder's own ink, and
// "Two lines" is that row exactly, so nobody's list changes on update. Every
// preset ends its first line with the status, where the seat has always been.
export const CHAT_ROW_PRESETS: Readonly<Record<ChatRowPreset, ChatRowLayout>> = {
  oneLine: { lines: [['icon', 'title', 'status']] },
  twoLines: { lines: [['machine', 'icon', 'project', 'status'], ['title'], ['agents']] },
  titleFirst: { lines: [['title', 'status'], ['machine', 'icon', 'project'], ['agents']] },
}

export const CHAT_ROW_PRESET_ORDER: readonly ChatRowPreset[] = ['oneLine', 'twoLines', 'titleFirst']

export const DEFAULT_CHAT_ROW_LAYOUT: ChatRowLayout = CHAT_ROW_PRESETS.twoLines

function isChatRowPiece(value: unknown): value is ChatRowPiece {
  return typeof value === 'string' && (CHAT_ROW_PIECES as readonly string[]).includes(value)
}

/**
 * Any list of lines, made into a layout the rows can draw: unknown pieces and
 * second copies dropped, the status moved to the end of its line, `agents`
 * moved to a line of its own at the end, empty lines left out, no more than three lines (the lines past the limit join the
 * last one that is allowed), and the title put back at the start of the first
 * line if it went missing.
 *
 * Null when the value is not a list of lines at all, so a caller can tell a
 * stored layout it should repair from one that is not there.
 */
export function normalizeChatRowLayout(value: unknown): ChatRowLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rawLines = (value as { lines?: unknown }).lines
  if (!Array.isArray(rawLines)) return null
  const seen = new Set<ChatRowPiece>()
  let lines: ChatRowPiece[][] = []
  for (const rawLine of rawLines) {
    if (!Array.isArray(rawLine)) continue
    const line: ChatRowPiece[] = []
    for (const piece of rawLine) {
      if (!isChatRowPiece(piece) || seen.has(piece)) continue
      seen.add(piece)
      if (piece !== 'agents' && piece !== 'status') line.push(piece)
    }
    if (rawLine.includes('status') && seen.has('status') && !lines.flat().includes('status')) line.push('status')
    if (line.length > 0) lines.push(line)
  }
  const room = seen.has('agents') ? CHAT_ROW_MAX_LINES - 1 : CHAT_ROW_MAX_LINES
  if (lines.length > room) lines = [...lines.slice(0, room - 1), lines.slice(room - 1).flat()]
  if (lines.length > 0) {
    // Merging lines past the limit can leave the status mid-line.
    const last = lines[lines.length - 1]
    if (last.includes('status')) lines[lines.length - 1] = [...last.filter((piece) => piece !== 'status'), 'status']
  }
  if (!seen.has('title')) {
    if (lines.length === 0) lines.push(['title'])
    else lines[0] = ['title', ...lines[0]]
  }
  if (seen.has('agents')) lines.push(['agents'])
  return { lines }
}

/**
 * The layout the two old settings described, so a stored row style keeps the
 * row it drew. Null when neither was stored, which leaves the default.
 *
 * - `full` was the two-line row, whatever the second setting said.
 * - `line` was the title alone, with the project (its icon and name), the
 *   machine, or both before it.
 *
 * Both had the status at the end of the first line.
 */
export function chatRowLayoutFromLegacy(rowStyle: unknown, lineDetail: unknown): ChatRowLayout | null {
  if (rowStyle !== 'full' && rowStyle !== 'line') return null
  if (rowStyle === 'full') return CHAT_ROW_PRESETS.twoLines
  switch (lineDetail) {
    case 'title':
      return { lines: [['title', 'status']] }
    case 'connection':
      return { lines: [['machine', 'title', 'status']] }
    case 'both':
      return { lines: [['machine', 'icon', 'project', 'title', 'status']] }
    default:
      // 'project' was the default, so a value this build does not know reads as it.
      return { lines: [['icon', 'project', 'title', 'status']] }
  }
}

export function chatRowLayoutsEqual(left: ChatRowLayout, right: ChatRowLayout): boolean {
  return (
    left.lines.length === right.lines.length &&
    left.lines.every(
      (line, index) =>
        line.length === right.lines[index].length && line.every((piece, at) => piece === right.lines[index][at]),
    )
  )
}

/** The preset a layout is, or null for one a person built. */
export function chatRowPresetOf(layout: ChatRowLayout): ChatRowPreset | null {
  return CHAT_ROW_PRESET_ORDER.find((preset) => chatRowLayoutsEqual(CHAT_ROW_PRESETS[preset], layout)) ?? null
}

/**
 * The lines one row draws, worked out for each place a row can sit. A row
 * picks its own by whether it is in the project tree and whether it shows a
 * machine; every row in that place shares the same arrays, so a row's props
 * change only when the layout does.
 */
export type ResolvedChatRowLayout = {
  flat: ChatRowPiece[][]
  flatWithMachine: ChatRowPiece[][]
  tree: ChatRowPiece[][]
  treeWithMachine: ChatRowPiece[][]
}

/**
 * The lines a row draws in one place.
 *
 * In the project tree a folder header above the row already names the
 * project, so the icon and the name are left out there, as they always were.
 * The machine is left out where there is none to show: a chat on this
 * computer, or one under a By connection fold, which already names it. A line
 * left with nothing to draw is not drawn.
 *
 * A line that loses its other pieces this way gives what it has left to the
 * title's line: the machine to its start, and the status to its end. That is
 * where a tree row has always worn them, and a line holding one small glyph
 * or a time would make the row a line taller for nothing.
 */
export function rowLinesFor(layout: ChatRowLayout, place: { tree: boolean; machine: boolean }): ChatRowPiece[][] {
  let movedMachine = false
  let movedStatus = false
  const lines: ChatRowPiece[][] = []
  for (const line of layout.lines) {
    let kept = line.filter(
      (piece) => !(place.tree && (piece === 'icon' || piece === 'project')) && (place.machine || piece !== 'machine'),
    )
    if (kept.length < line.length && kept.every((piece) => piece === 'machine' || piece === 'status')) {
      movedMachine ||= kept.includes('machine')
      movedStatus ||= kept.includes('status')
      kept = []
    }
    if (kept.length > 0) lines.push(kept)
  }
  const titleLine = lines.findIndex((line) => line.includes('title'))
  if (titleLine >= 0 && (movedMachine || movedStatus)) {
    lines[titleLine] = [
      ...(movedMachine ? (['machine'] as const) : []),
      ...lines[titleLine],
      ...(movedStatus ? (['status'] as const) : []),
    ]
  }
  return lines
}

export function resolveChatRowLayout(layout: ChatRowLayout): ResolvedChatRowLayout {
  return {
    flat: rowLinesFor(layout, { tree: false, machine: false }),
    flatWithMachine: rowLinesFor(layout, { tree: false, machine: true }),
    tree: rowLinesFor(layout, { tree: true, machine: false }),
    treeWithMachine: rowLinesFor(layout, { tree: true, machine: true }),
  }
}

/** The lines for one row, from the layout worked out for every place. */
export function rowLinesOf(
  resolved: ResolvedChatRowLayout,
  place: { tree: boolean; machine: boolean },
): ChatRowPiece[][] {
  if (place.tree) return place.machine ? resolved.treeWithMachine : resolved.tree
  return place.machine ? resolved.flatWithMachine : resolved.flat
}

/** Where a row's own parts go among its lines, from `placeRowPieces`. */
export type PlacedRowPieces = {
  /** The line that holds the title. */
  titleLine: number
  /** The pieces before the title on its line, and those after it (never the status, which is the seat's). */
  beforeTitle: ChatRowPiece[]
  afterTitle: ChatRowPiece[]
  /** The line that ends with the status, or -1 when the layout leaves it out. */
  statusLine: number
  agentsDrawn: boolean
  /**
   * In the tree, a row whose first line is its title, holding the status,
   * gives its seat to the first of the agents' lines when it has any. That is
   * where the tree has carried it since 2026-09-04, so the title takes the
   * whole of its line (owner ruling). Only then does each agent's line say its
   * own status. Anywhere else the row says its status once, where the layout
   * put it, or not at all when the person took it out, and the agents' lines
   * say none.
   */
  seatMayRideAgentLines: boolean
}

export function placeRowPieces(lines: readonly ChatRowPiece[][], flat: boolean): PlacedRowPieces {
  const titleLine = Math.max(
    0,
    lines.findIndex((line) => line.includes('title')),
  )
  const titlePieces = lines[titleLine] ?? ['title']
  const at = titlePieces.indexOf('title')
  const statusLine = lines.findIndex((line) => line.includes('status'))
  const agentsDrawn = lines.some((line) => line[0] === 'agents')
  return {
    titleLine,
    beforeTitle: titlePieces.slice(0, Math.max(0, at)),
    afterTitle: titlePieces.slice(at + 1).filter((piece) => piece !== 'status'),
    statusLine,
    agentsDrawn,
    seatMayRideAgentLines: !flat && titleLine === 0 && agentsDrawn && statusLine === 0,
  }
}

/**
 * The pieces the builder offers to add: the ones the layout leaves out. The
 * agents' lines are not offered while three lines are in use, because adding
 * them there would have to merge two of the person's lines to make room.
 */
export function chatRowSpares(layout: ChatRowLayout): ChatRowPiece[] {
  const used = new Set(layout.lines.flat())
  return CHAT_ROW_PIECES.filter(
    (piece) => !used.has(piece) && (piece !== 'agents' || layout.lines.length < CHAT_ROW_MAX_LINES),
  )
}

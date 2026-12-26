import { syntaxTree } from '@codemirror/language'
import type { ChangeSpec, EditorState } from '@codemirror/state'
import type { Command } from '@codemirror/view'

/**
 * Tab and Shift+Tab in a list: the item the caret is in goes one level in, or
 * one level out, with everything under it. In markdown an item belongs to the
 * one above it once it starts where that one's words do, which depends on how
 * wide its marker is, so the step is measured, not a fixed number of spaces.
 *
 * Outside a list the key is not taken and moves focus, as it does in the rest
 * of the window. So is Shift+Tab on an item with no level to leave, which keeps
 * a way out of the field for someone who has only the keyboard.
 */

type Item = { indent: number; content: number; number: number | null }

const MARKER = /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])([ \t]+|$)/u
const TAB_WIDTH = 4

const widthOf = (space: string): number => {
  let width = 0
  for (const char of space) width += char === '\t' ? TAB_WIDTH - (width % TAB_WIDTH) : 1
  return width
}

const indentOf = (text: string): string => /^[ \t]*/u.exec(text)![0]

function itemOf(text: string): Item | null {
  const match = MARKER.exec(text)
  if (!match) return null
  const indent = widthOf(match[1])
  // The marker and one space, or as many as were typed, up to where indented code would start.
  const marker = match[0].length - match[1].length - match[3].length
  const gap = widthOf(match[3])
  return {
    indent,
    content: indent + marker + (gap >= 1 && gap <= 4 ? gap : 1),
    number: match[2] === undefined ? null : Number(match[2]),
  }
}

function inListItem(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).resolveInner(pos, 1).cursor(); ;) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return false
    if (node.name === 'ListItem') return true
    if (!node.parent()) return false
  }
}

/** The first line of the item that `pos` is in, or null outside a list. */
function itemLineAt(state: EditorState, pos: number): number | null {
  const at = state.doc.lineAt(pos).number
  for (let number = at; number >= 1; number--) {
    const line = state.doc.line(number)
    if (itemOf(line.text)) return inListItem(state, line.from + indentOf(line.text).length) ? number : null
    // A blank line, or words at the margin, below an item: no longer in it.
    if (!line.text.trim() || (number !== at && !indentOf(line.text))) return null
  }
  return null
}

/** Whether every item of the list that line `at` is in, two or more, has the same number. */
function numbersAlike(state: EditorState, at: number): boolean {
  const { doc } = state
  const item = itemOf(doc.line(at).text)!
  if (item.number === null) return false
  let others = 0
  for (const step of [-1, 1])
    for (let number = at + step; number >= 1 && number <= doc.lines; number += step) {
      const { text } = doc.line(number)
      const other = itemOf(text)
      if (!other ? !indentOf(text) : other.indent < item.indent) break
      if (!other || other.indent > item.indent) continue
      if (other.number === null) break
      if (other.number !== item.number) return false
      others++
    }
  return others > 0
}

function moveItem(state: EditorState, way: 'in' | 'out'): ChangeSpec[] | null {
  const { doc } = state
  const selection = state.selection.main
  const first = itemLineAt(state, selection.from)
  if (first === null) return null
  const item = itemOf(doc.line(first).text)!

  // The item above that this one goes under, or the one it leaves.
  let under: Item | null = null
  let start = first
  for (let number = first - 1; number >= 1; number--) {
    const { text } = doc.line(number)
    const above = itemOf(text)
    if (!above && text.trim() && !indentOf(text)) break
    start = number
    if (!above || under) continue
    if (way === 'in' ? above.indent <= item.indent : above.indent < item.indent) under = above
  }
  let target: number
  if (way === 'in') {
    // The first item of its list has nothing to go under.
    if (!under || item.indent >= under.content) return []
    target = under.content
  } else {
    if (item.indent === 0) return null
    target = under?.indent ?? 0
  }

  // Everything selected, and what is under the last of it.
  let last = Math.max(first, doc.lineAt(selection.to).number)
  while (last < doc.lines) {
    const { text } = doc.line(last + 1)
    if (!text.trim() || widthOf(indentOf(text)) <= item.indent) break
    last++
  }

  const changes: ChangeSpec[] = []
  const counts = new Map<number, number>()
  // The number that each list began at before the move, by its level.
  const starts = new Map<number, number>()
  // A list that numbers every item alike is left to number itself.
  let alike = numbersAlike(state, first)
  for (let number = start; number <= doc.lines; number++) {
    const line = doc.line(number)
    const own = itemOf(line.text)
    if (!own) {
      if (number > last && line.text.trim() && !indentOf(line.text)) break
      if (number > last && !line.text.trim()) break
    }
    const space = indentOf(line.text)
    const moved = number >= first && number <= last && line.text.trim() !== ''
    const indent = moved ? Math.max(0, widthOf(space) + target - item.indent) : widthOf(space)
    if (moved) changes.push({ from: line.from, to: line.from + space.length, insert: ' '.repeat(indent) })
    if (!own) continue
    for (const level of counts.keys()) if (level > indent) counts.delete(level)
    for (const level of starts.keys()) if (level > own.indent) starts.delete(level)
    if (own.number === null) {
      counts.delete(indent)
      starts.delete(own.indent)
      continue
    }
    if (!starts.has(own.indent)) starts.set(own.indent, own.number)
    const before = counts.get(indent)
    if (number < first && before === own.number) alike = true
    // Only the item that moved begins a new list, at 1. Any other that is now
    // the first at its level goes on from where its list began.
    const next =
      number < first || alike
        ? own.number
        : before !== undefined
          ? before + 1
          : number === first
            ? 1
            : starts.get(own.indent)!
    counts.set(indent, next)
    if (next !== own.number) {
      const from = line.from + space.length
      changes.push({
        from,
        to: from + String(line.text.slice(space.length).match(/^\d+/u)![0]).length,
        insert: String(next),
      })
    }
  }
  return changes
}

const move =
  (way: 'in' | 'out'): Command =>
  (view) => {
    if (view.state.readOnly) return false
    const changes = moveItem(view.state, way)
    if (!changes) return false
    if (changes.length > 0)
      view.dispatch({ changes, userEvent: way === 'in' ? 'input.indent' : 'delete.dedent', scrollIntoView: true })
    return true
  }

export const nestListItem = move('in')
export const liftListItem = move('out')

export type AnsiColor = { kind: 'palette'; index: number } | { kind: 'rgb'; r: number; g: number; b: number }
export type AnsiSpan = {
  text: string
  fg?: AnsiColor
  bg?: AnsiColor
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
  inverse?: boolean
  strike?: boolean
}
export type AnsiLine = AnsiSpan[]

// One character of a row, or in a row that was only ever added to, a stretch
// of them in one style.
type Cell = { text: string; style: Omit<AnsiSpan, 'text'> }
/**
 * A row holds stretches of text until something writes over it (a progress line
 * after `\r`, a backspace, an erase), and one cell a character from then on.
 * Nearly every line of a log is only ever added to, and an object for each of
 * its characters made a 2 MB log cost over 100 MB to read.
 */
type Row = { cells: Cell[]; split: boolean; length: number }
type AnsiState = {
  rows: Row[]
  cursor: number
  style: Omit<AnsiSpan, 'text'>
  pending: string
  escapeKind?: 'start' | 'csi' | 'osc' | 'intermediate'
  oscEscape?: boolean
  consumed: number
}

const INPUT_CAP = 2 * 1024 * 1024

function color(value: number): AnsiColor | undefined {
  return Number.isInteger(value) && value >= 0 && value <= 255 ? { kind: 'palette', index: value } : undefined
}

function updateStyle(state: AnsiState, params: string): void {
  const values = params === '' ? [0] : params.split(';').map(Number)
  const next = { ...state.style }
  for (let i = 0; i < values.length; i++) {
    const code = values[i]
    if (code === 0) {
      for (const key of Object.keys(next) as Array<keyof typeof next>) delete next[key]
    } else if (code === 1) next.bold = true
    else if (code === 2) next.dim = true
    else if (code === 3) next.italic = true
    else if (code === 4) next.underline = true
    else if (code === 7) next.inverse = true
    else if (code === 9) next.strike = true
    else if (code === 22) {
      delete next.bold
      delete next.dim
    } else if (code === 23) delete next.italic
    else if (code === 24) delete next.underline
    else if (code === 27) delete next.inverse
    else if (code === 29) delete next.strike
    else if (code >= 30 && code <= 37) next.fg = color(code - 30)
    else if (code >= 40 && code <= 47) next.bg = color(code - 40)
    else if (code >= 90 && code <= 97) next.fg = color(code - 90 + 8)
    else if (code >= 100 && code <= 107) next.bg = color(code - 100 + 8)
    else if (code === 39) delete next.fg
    else if (code === 49) delete next.bg
    else if (code === 38 || code === 48) {
      const channel = code === 38 ? 'fg' : 'bg'
      if (values[i + 1] === 5 && i + 2 < values.length) {
        const parsed = color(values[i + 2])
        if (parsed) next[channel] = parsed
        i += 2
      } else if (values[i + 1] === 2 && i + 4 < values.length) {
        const channels = values.slice(i + 2, i + 5)
        if (channels.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
          next[channel] = { kind: 'rgb', r: channels[0], g: channels[1], b: channels[2] }
        }
        i += 4
      }
    }
  }
  state.style = next
}

function newRow(): Row {
  return { cells: [], split: false, length: 0 }
}

/** The row with one cell for each character, so that one can be written over. */
function splitRow(row: Row): Cell[] {
  if (!row.split) {
    row.cells = row.cells.flatMap(({ text, style }) => Array.from(text, (char) => ({ text: char, style })))
    row.split = true
  }
  return row.cells
}

const SURROGATE = /[\ud800-\udfff]/
const LOW_SURROGATE_FIRST = /^[\udc00-\udfff]/

/** Text with no control character in it, written from the cursor on. */
function writeText(state: AnsiState, text: string): void {
  const row = state.rows[state.rows.length - 1]
  if (!row.split && state.cursor === row.length) {
    const last = row.cells.at(-1)
    // The second half of a character that two chunks cut in two stays apart from
    // the first: joined, they would be one cell where the cursor counted two.
    if (last && last.style === state.style && !LOW_SURROGATE_FIRST.test(text)) last.text += text
    else row.cells.push({ text, style: state.style })
    // The cursor counts characters, and one outside the basic plane is one.
    row.length += SURROGATE.test(text) ? Array.from(text).length : text.length
    state.cursor = row.length
    return
  }
  const cells = splitRow(row)
  for (const char of text) cells[state.cursor++] = { text: char, style: state.style }
  row.length = cells.length
}

const CONTROL = /[\n\r\b]/g

function appendPlain(state: AnsiState, text: string): void {
  let from = 0
  for (const { 0: control, index } of text.matchAll(CONTROL)) {
    if (index > from) writeText(state, text.slice(from, index))
    from = index + 1
    if (control === '\n') {
      state.rows.push(newRow())
      state.cursor = 0
    } else if (control === '\r') state.cursor = 0
    else state.cursor = Math.max(0, state.cursor - 1)
  }
  if (from < text.length) writeText(state, from ? text.slice(from) : text)
}

/**
 * `CSI K`: erase in the current row — from the cursor to the end (0, the
 * default), from the start through the cursor (1), or all of it (2) — the way
 * a progress line clears itself after `\r`. The cursor does not move; the
 * cells before it that were erased read as spaces, so a row never has a hole.
 */
function eraseInLine(state: AnsiState, params: string): void {
  const row = state.rows[state.rows.length - 1]
  const mode = params === '' ? 0 : Number(params)
  if (mode !== 0 && mode !== 1 && mode !== 2) return
  // Nothing after the cursor to erase, as in the `CSI K` that ends many a line.
  if (mode === 0 && row.length <= state.cursor) return
  const cells = splitRow(row)
  if (mode !== 0) {
    const blank = Math.min(cells.length, mode === 1 ? state.cursor + 1 : cells.length)
    for (let index = 0; index < blank; index++) cells[index] = { text: ' ', style: {} }
  }
  if (mode !== 1 && cells.length > state.cursor) cells.length = state.cursor
  row.length = cells.length
}

function sameStyle(a: Cell['style'], b: Cell['style']): boolean {
  return (
    a.bold === b.bold &&
    a.dim === b.dim &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.inverse === b.inverse &&
    a.strike === b.strike &&
    sameColor(a.fg, b.fg) &&
    sameColor(a.bg, b.bg)
  )
}

function sameColor(a: AnsiColor | undefined, b: AnsiColor | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.kind === 'palette') return b.kind === 'palette' && a.index === b.index
  return b.kind === 'rgb' && a.r === b.r && a.g === b.g && a.b === b.b
}

function toLines(state: AnsiState): AnsiLine[] {
  return state.rows.map((row) => {
    const line: AnsiLine = []
    let style: Cell['style'] | undefined
    for (const cell of row.cells) {
      // Cells written in one stretch share one style object, so most need no comparison.
      if (style && (style === cell.style || sameStyle(style, cell.style))) line[line.length - 1].text += cell.text
      else line.push({ text: cell.text, ...cell.style })
      style = cell.style
    }
    return line
  })
}

function createState(): AnsiState {
  return { rows: [newRow()], cursor: 0, style: {}, pending: '', consumed: 0 }
}

function consumeEscape(state: AnsiState, char: string): boolean {
  state.pending += char
  // CAN and SUB abort a sequence wherever they land in it, and what follows is
  // text again; read as part of an OSC, a cancelled title hid all the rest.
  if (char === '\x18' || char === '\x1a') {
    state.pending = ''
    state.escapeKind = undefined
    state.oscEscape = false
    return true
  }
  if (state.escapeKind === 'start') {
    if (char === '[' || char === ']') {
      state.escapeKind = char === '[' ? 'csi' : 'osc'
      state.oscEscape = false
      return false
    }
    // Intermediate bytes (`ESC ( B` selects a character set) run until a
    // final byte; ending the escape at the first one printed that final "B".
    if (char >= ' ' && char <= '/') {
      state.escapeKind = 'intermediate'
      return false
    }
    state.pending = ''
    state.escapeKind = undefined
    return true
  }
  if (state.escapeKind === 'intermediate') {
    if (char >= ' ' && char <= '/') return false
    state.pending = ''
    state.escapeKind = undefined
    return true
  }
  if (state.escapeKind === 'csi') {
    const final = char.charCodeAt(0)
    if (final >= 0x40 && final <= 0x7e) {
      if (char === 'm') updateStyle(state, state.pending.slice(2, -1))
      else if (char === 'K') eraseInLine(state, state.pending.slice(2, -1))
      state.pending = ''
      state.escapeKind = undefined
      return true
    }
    return false
  }
  if (state.escapeKind === 'osc') {
    // Inspect only the new character: indexing/endsWith on the growing rope
    // flattens it every byte and makes an unterminated OSC quadratic.
    if (char === '\x07' || (state.oscEscape && char === '\\')) {
      state.pending = ''
      state.escapeKind = undefined
      state.oscEscape = false
      return true
    }
    if (state.oscEscape) {
      // An ESC that is not the `ESC \\` terminator cuts the OSC short and
      // starts the next escape, as a terminal reads it, rather than swallowing
      // everything after it into an OSC that never ends.
      state.pending = '\x1b'
      state.escapeKind = 'start'
      state.oscEscape = false
      return consumeEscape(state, char)
    }
    state.oscEscape = char === '\x1b'
    return false
  }
  state.pending = ''
  return true
}

// eslint-disable-next-line no-control-regex -- the escape byte is what is being looked for
const WHOLE_ESCAPE = /\x1b\[([\d;]*)([mK])/y

function consume(state: AnsiState, chunk: string): void {
  const remaining = Math.max(0, INPUT_CAP - state.consumed)
  const parsed = chunk.slice(0, remaining)
  state.consumed += parsed.length
  let at = 0
  while (at < parsed.length) {
    if (state.pending) {
      // An escape is read a character at a time; the text around it is not.
      const char = String.fromCodePoint(parsed.codePointAt(at)!)
      at += char.length
      consumeEscape(state, char)
      continue
    }
    const escape = parsed.indexOf('\x1b', at)
    const end = escape < 0 ? parsed.length : escape
    if (end > at) appendPlain(state, parsed.slice(at, end))
    at = end
    if (escape < 0) break
    // A whole colour change or erase, which is nearly every escape of a log.
    // Anything else, and one that the chunk cuts short, is read below.
    WHOLE_ESCAPE.lastIndex = at
    const whole = WHOLE_ESCAPE.exec(parsed)
    if (whole) {
      if (whole[2] === 'm') updateStyle(state, whole[1])
      else eraseInLine(state, whole[1])
      at += whole[0].length
      continue
    }
    state.pending = '\x1b'
    state.escapeKind = 'start'
    at += 1
  }
  if (parsed.length < chunk.length) {
    if (state.pending) {
      appendPlain(state, state.pending)
      state.pending = ''
      state.escapeKind = undefined
      state.oscEscape = false
    }
    appendPlain(state, chunk.slice(parsed.length))
  }
}

export function parseAnsi(text: string): AnsiLine[] {
  const state = createState()
  consume(state, text)
  return toLines(state)
}

/**
 * Terminal output as the words it leaves on screen: colour, cursor and OSC
 * escapes gone, and a line a progress bar redrew with `\r` as it ended up.
 * For output shown as plain text (a CLI's install or update log), where the
 * escapes would otherwise print as `[32m` and the bar as every frame of it.
 */
export function ansiPlainText(text: string): string {
  return parseAnsi(text)
    .map((line) => line.map((span) => span.text).join(''))
    .join('\n')
}

/**
 * {@link ansiPlainText} for a log that grows while it is shown (an install or
 * update streaming in): each call parses only what was appended since the
 * last, and reads back only the row still being written, rather than parsing
 * the whole log again for every chunk. A text that does not continue the last
 * one (a new run) is read from its start.
 */
export function createAnsiPlainTextReader(): (text: string) => string {
  let source = ''
  let state = createState()
  // The rows no later character can change (every one before the cursor's),
  // each with its newline.
  let finished = ''
  let finishedRows = 0
  const rowText = (row: Row) => row.cells.map((cell) => cell.text).join('')
  return (text) => {
    if (!text.startsWith(source)) {
      source = ''
      state = createState()
      finished = ''
      finishedRows = 0
    }
    consume(state, text.slice(source.length))
    source = text
    for (; finishedRows < state.rows.length - 1; finishedRows += 1)
      finished += `${rowText(state.rows[finishedRows]!)}\n`
    return finished + rowText(state.rows.at(-1) ?? newRow())
  }
}

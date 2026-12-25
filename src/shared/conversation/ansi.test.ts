import assert from 'node:assert/strict'
import { test } from 'vitest'
import { ansiPlainText, createAnsiPlainTextReader, parseAnsi, type AnsiColor, type AnsiLine } from './ansi'

const fg = (index: number): AnsiColor => ({ kind: 'palette', index })
const rgb = (r: number, g: number, b: number): AnsiColor => ({ kind: 'rgb', r, g, b })

test('parses styling, controls, and terminal progress into spans', () => {
  const cases: Array<[string, AnsiLine[]]> = [
    ['', [[]]],
    ['plain', [[{ text: 'plain' }]]],
    ['a\nb', [[{ text: 'a' }], [{ text: 'b' }]]],
    ['a\r\nb', [[{ text: 'a' }], [{ text: 'b' }]]],
    ['a\n', [[{ text: 'a' }], []]],
    ['abc\rX', [[{ text: 'Xbc' }]]],
    ['abc\rXY', [[{ text: 'XYc' }]]],
    ['abc\bX', [[{ text: 'abX' }]]],
    ['\bX', [[{ text: 'X' }]]],
    ['\x1b[31mred', [[{ text: 'red', fg: fg(1) }]]],
    ['\x1b[32mgreen', [[{ text: 'green', fg: fg(2) }]]],
    ['\x1b[37mwhite', [[{ text: 'white', fg: fg(7) }]]],
    ['\x1b[90mgray', [[{ text: 'gray', fg: fg(8) }]]],
    ['\x1b[97mbright', [[{ text: 'bright', fg: fg(15) }]]],
    ['\x1b[41mred', [[{ text: 'red', bg: fg(1) }]]],
    ['\x1b[47mwhite', [[{ text: 'white', bg: fg(7) }]]],
    ['\x1b[100mgray', [[{ text: 'gray', bg: fg(8) }]]],
    ['\x1b[107mbright', [[{ text: 'bright', bg: fg(15) }]]],
    ['\x1b[38;5;196mred', [[{ text: 'red', fg: fg(196) }]]],
    ['\x1b[48;5;17mbg', [[{ text: 'bg', bg: fg(17) }]]],
    ['\x1b[38;2;12;34;56mrgb', [[{ text: 'rgb', fg: rgb(12, 34, 56) }]]],
    ['\x1b[48;2;2;4;6mbg', [[{ text: 'bg', bg: rgb(2, 4, 6) }]]],
    ['\x1b[1mbold', [[{ text: 'bold', bold: true }]]],
    ['\x1b[2mdim', [[{ text: 'dim', dim: true }]]],
    ['\x1b[3mitalic', [[{ text: 'italic', italic: true }]]],
    ['\x1b[4munder', [[{ text: 'under', underline: true }]]],
    ['\x1b[7minverse', [[{ text: 'inverse', inverse: true }]]],
    ['\x1b[9mstrike', [[{ text: 'strike', strike: true }]]],
    ['\x1b[1;31mhi', [[{ text: 'hi', bold: true, fg: fg(1) }]]],
    [
      '\x1b[1;2;3;4;7;9mx',
      [[{ text: 'x', bold: true, dim: true, italic: true, underline: true, inverse: true, strike: true }]],
    ],
    ['\x1b[31mred\x1b[0mplain', [[{ text: 'red', fg: fg(1) }, { text: 'plain' }]]],
    ['\x1b[1mb\x1b[22mn', [[{ text: 'b', bold: true }, { text: 'n' }]]],
    ['\x1b[3mi\x1b[23mn', [[{ text: 'i', italic: true }, { text: 'n' }]]],
    ['\x1b[4mu\x1b[24mn', [[{ text: 'u', underline: true }, { text: 'n' }]]],
    ['\x1b[7mi\x1b[27mn', [[{ text: 'i', inverse: true }, { text: 'n' }]]],
    ['\x1b[9ms\x1b[29mn', [[{ text: 's', strike: true }, { text: 'n' }]]],
    ['\x1b[31mr\x1b[39mn', [[{ text: 'r', fg: fg(1) }, { text: 'n' }]]],
    ['\x1b[41mr\x1b[49mn', [[{ text: 'r', bg: fg(1) }, { text: 'n' }]]],
    ['\x1b[31;44mx', [[{ text: 'x', fg: fg(1), bg: fg(4) }]]],
    ['\x1b[2Ktext', [[{ text: 'text' }]]],
    ['\x1b[?25ltext', [[{ text: 'text' }]]],
    ['\x1b]0;title\x07text', [[{ text: 'text' }]]],
    ['\x1b]0;title\x1b\\text', [[{ text: 'text' }]]],
    ['\x1b]8;;https://example.com\x07link\x1b]8;;\x07', [[{ text: 'link' }]]],
    ['10%\r20%\r100%', [[{ text: '100%' }]]],
    ['\x1b[31mred\nnext', [[{ text: 'red', fg: fg(1) }], [{ text: 'next', fg: fg(1) }]]],
  ]
  assert.ok(cases.length >= 40)
  for (const [input, expected] of cases) assert.deepEqual(parseAnsi(input), expected, JSON.stringify(input))
})

// What a log shows as it grows by `chunks`, after each of them.
function shownAfter(...chunks: string[]): string[] {
  const read = createAnsiPlainTextReader()
  let log = ''
  return chunks.map((chunk) => read((log += chunk)))
}

const CAP = 2 * 1024 * 1024

test('keeps escape sequences and cursor state across chunks', () => {
  assert.deepEqual(shownAfter('abc\x1b[38;2;1;', '2;3mX', '\rY'), ['abc', 'abcX', 'YbcX'])
  assert.deepEqual(parseAnsi('abc\x1b[38;2;1;2;3mX\rY'), [
    [{ text: 'Y', fg: rgb(1, 2, 3) }, { text: 'bc' }, { text: 'X', fg: rgb(1, 2, 3) }],
  ])
  assert.deepEqual(shownAfter('\x1b]8;;https://example.com\x1b', '\\visible'), ['', 'visible'])
  assert.equal(shownAfter('x'.repeat(CAP), 'tail')[1].endsWith('xtail'), true)
})

test('long incomplete OSC and CSI sequences remain linear and terminate across chunks', () => {
  const start = performance.now()
  const long = Array.from({ length: 16 }, () => '1'.repeat(64 * 1024))
  assert.equal(shownAfter('\x1b]', ...long, '\x1b', '\\visible').at(-1), 'visible')
  assert.equal(shownAfter('\x1b[', ...long, 'Kvisible').at(-1), 'visible')
  assert.ok(performance.now() - start < 1500, 'bounded control parsing must not rescan the growing pending sequence')
  assert.deepEqual(shownAfter('\x1b]', 'title\x1b', '\x07done'), ['', '', 'done'])
  // Past the cap the rest is text, an escape cut by it included.
  assert.equal(shownAfter('x'.repeat(CAP - 3), '\x1b]x\x1b[31m')[1].endsWith('x\x1b]x\x1b[31m'), true)
})

test('character set selections leave no stray final byte, even split across chunks', () => {
  // tput sgr0 emits `ESC ( B` after resetting colors.
  assert.deepEqual(parseAnsi('\x1b[31mred\x1b(B\x1b[m done'), [[{ text: 'red', fg: fg(1) }, { text: ' done' }]])
  assert.deepEqual(parseAnsi('a\x1b)0b\x1b#8c'), [[{ text: 'abc' }]])
  assert.deepEqual(shownAfter('x\x1b(', 'By'), ['x', 'xy'])
})

test('plain text keeps the words a terminal would show and drops every escape', () => {
  assert.equal(
    ansiPlainText(
      '\x1b[32madded\x1b[39m 3 packages\n\x1b]8;;https://example.com\x07docs\x1b]8;;\x07\nfetching 10%\rfetching 100%\n',
    ),
    'added 3 packages\ndocs\nfetching 100%\n',
  )
})

test('a line that clears itself after a carriage return reads as what it was cleared to', () => {
  assert.equal(ansiPlainText('Downloading package 100%\r\x1b[KDone\n'), 'Done\n')
  assert.equal(ansiPlainText('resolving dependencies...\r\x1b[2Kok'), 'ok')
  assert.equal(ansiPlainText('abcdef\rxyz\x1b[1K'), '    ef')
})

test('an OSC cut short by another escape ends there instead of swallowing the rest', () => {
  assert.equal(ansiPlainText('\x1b]0;title\x1b[31mred text\x1b[0m'), 'red text')
})

test('CAN or SUB cancels a sequence, and the text after it is shown', () => {
  assert.equal(ansiPlainText('\x1b]0;title\x18after'), 'after')
  assert.equal(ansiPlainText('\x1b[12\x1aafter'), 'after')
})

test('a growing log read chunk by chunk reads as the whole of it parsed at once', () => {
  const log =
    '\x1b[32madded\x1b[39m 3 packages\n\x1b]8;;https://example.com\x07docs\x1b]8;;\x07\nfetching 10%\rfetching 100%\x1b[K\nbar \x1b[1mdone\x1b[0m'
  for (const size of [1, 2, 3, 5, 8, 13]) {
    const read = createAnsiPlainTextReader()
    let shown = ''
    for (let end = size; end < log.length + size; end += size) {
      const sofar = log.slice(0, end)
      shown = read(sofar)
      assert.equal(shown, ansiPlainText(sofar), `after ${end} characters, read ${size} at a time`)
    }
    assert.equal(shown, ansiPlainText(log))
  }
  // A new run is read from its start.
  const read = createAnsiPlainTextReader()
  read('first run\n')
  assert.equal(read('second'), 'second')
})

test('a line written over after it was built up in stretches keeps each character in its place and colour', () => {
  assert.deepEqual(parseAnsi('\x1b[31mred\x1b[0mplain\rX\x1b[32mY'), [
    [{ text: 'X' }, { text: 'Y', fg: fg(2) }, { text: 'd', fg: fg(1) }, { text: 'plain' }],
  ])
  // A character outside the basic plane is one step of the cursor.
  assert.equal(ansiPlainText('a😀b\b\bX'), 'aXb')
  assert.equal(ansiPlainText('😀😀 done\r\x1b[1Kx'), 'x😀 done')
})

test('two colours that are the same colour are one stretch, however each was set', () => {
  assert.deepEqual(parseAnsi('\x1b[31ma\x1b[0m\x1b[31mb\x1b[0m\x1b[38;2;1;2;3mc\x1b[38;2;1;2;3md\x1b[38;2;1;2;4me'), [
    [
      { text: 'ab', fg: fg(1) },
      { text: 'cd', fg: rgb(1, 2, 3) },
      { text: 'e', fg: rgb(1, 2, 4) },
    ],
  ])
})

import { expect, test } from 'vitest'

import { trimMessageText } from './messageText'

test('pasted code keeps the indentation of its first line', () => {
  expect(trimMessageText('    if (a) {\n      b()\n    }\n')).toBe('    if (a) {\n      b()\n    }')
  expect(trimMessageText('\n  \n\tfirst\r\n\tsecond\r\n\n')).toBe('\tfirst\r\n\tsecond')
  expect(trimMessageText('first\n  second')).toBe('first\n  second')
})

test('a single line and a slash command start at the margin', () => {
  expect(trimMessageText('  hello \n')).toBe('hello')
  expect(trimMessageText('\n  /compact keep\nthe plan')).toBe('/compact keep\nthe plan')
  expect(trimMessageText('  // a comment\n  code()')).toBe('  // a comment\n  code()')
  expect(trimMessageText(' \n\t\n')).toBe('')
})

test('one stray space before prose goes, and one that lines up with the rest stays', () => {
  expect(trimMessageText(' Plan it.\nThen build it.')).toBe('Plan it.\nThen build it.')
  expect(trimMessageText(' * one\n * two')).toBe(' * one\n * two')
})

test('trimming twice changes nothing', () => {
  for (const text of ['  a\n b', '\n\n  a\n b ', ' /x\n y', '  a', ''])
    expect(trimMessageText(trimMessageText(text))).toBe(trimMessageText(text))
})

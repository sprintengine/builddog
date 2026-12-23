import { expect, test } from 'vitest'

import { argumentsOfLine, lineOfArguments, shownArgumentLine } from './argument-line'

test.each<[string, string[] | null]>([
  ['', []],
  ['  -y   @vendor/server ', ['-y', '@vendor/server']],
  ['--root "/Users/dev/My notes" --label=\'two words\'', ['--root', '/Users/dev/My notes', '--label=two words']],
  ['--json \'{"a": 1}\'', ['--json', '{"a": 1}']],
  ['--json "{\\"a\\": 1}"', ['--json', '{"a": 1}']],
  ['/Users/dev/My\\ notes ""', ['/Users/dev/My notes', '']],
  ['C:\\work\\ "C:\\My files\\" \\\\nas\\share', ['C:\\work\\', 'C:\\My files\\', '\\\\nas\\share']],
  ['--root "/Users/dev', null],
])('%s', (line, args) => {
  expect(argumentsOfLine(line)).toEqual(args)
})

test('arguments written as a line read back as they were', () => {
  const args = ['-y', '', 'two words', "it's", 'say "hi"', `both ' and "`, 'C:\\My files\\', 'a\\ b', '\\', 'tab\there']
  expect(argumentsOfLine(lineOfArguments(args))).toEqual(args)
})

test('the line that was typed is shown while it still says what runs', () => {
  const argsLine = "--label='two words'"
  expect(shownArgumentLine({ args: ['--label=two words'], argsLine })).toBe(argsLine)
  expect(shownArgumentLine({ args: ['--other'], argsLine })).toBe('--other')
  expect(shownArgumentLine({ args: ['two words'] })).toBe('"two words"')
})

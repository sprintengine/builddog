import { expect, test } from 'vitest'

import { terminalExitLine } from './terminalExitLine'

test('a normal exit is quiet, and a failure is red', () => {
  expect(terminalExitLine(0, '[ended]')).toBe('\r\n\x1b[2m[ended]\x1b[0m\r\n')
  expect(terminalExitLine(1, '[ended]')).toBe('\r\n\x1b[31m[ended]\x1b[0m\r\n')
  expect(terminalExitLine(-1, '[ended]')).toContain('\x1b[31m')
})

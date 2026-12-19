import assert from 'node:assert/strict'
import { test } from 'vitest'

import { machinePath, plainPathOf } from './machine-paths'

// Copy path on a file of an SSH machine gives the path that the machine
// spells, which pastes into its terminal, and not this computer's address for it.
test('a path on an SSH machine copies as that machine spells it, and any other path as it is', () => {
  assert.equal(plainPathOf(machinePath('build-box', '/home/dev/repo/a.ts')), '/home/dev/repo/a.ts')
  assert.equal(plainPathOf('/Users/dev/repo/a.ts'), '/Users/dev/repo/a.ts')
  assert.equal(plainPathOf('C:\\Users\\dev\\a.ts'), 'C:\\Users\\dev\\a.ts')
})

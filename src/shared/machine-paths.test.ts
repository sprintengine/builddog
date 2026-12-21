import assert from 'node:assert/strict'
import { test } from 'vitest'

import { isMachinePath, isPairedPath, machinePath, pairedPath, parsePairedPath, plainPathOf } from './machine-paths'

// Copy path on a file of an SSH machine gives the path that the machine
// spells, which pastes into its terminal, and not this computer's address for it.
test('a path on an SSH machine copies as that machine spells it, and any other path as it is', () => {
  assert.equal(plainPathOf(machinePath('build-box', '/home/dev/repo/a.ts')), '/home/dev/repo/a.ts')
  assert.equal(plainPathOf('/Users/dev/repo/a.ts'), '/Users/dev/repo/a.ts')
  assert.equal(plainPathOf('C:\\Users\\dev\\a.ts'), 'C:\\Users\\dev\\a.ts')
})

// A paired desktop's files are spelled by the pairing that reaches it, with
// forward slashes whatever the desktop is, and go back to it as it spells them.
test("a paired desktop's paths round-trip, a Windows desktop's drives and shares included", () => {
  assert.equal(pairedPath('tnc_abc', '/Users/dev/repo'), 'paired://tnc_abc/Users/dev/repo')
  assert.equal(pairedPath('tnc_abc', 'C:\\Users\\dev\\repo'), 'paired://tnc_abc/C:/Users/dev/repo')
  assert.equal(pairedPath('tnc_abc', '\\\\nas\\share\\repo'), 'paired://tnc_abc//nas/share/repo')
  for (const path of ['/Users/dev/repo', 'C:\\Users\\dev\\repo', 'C:\\', '\\\\nas\\share\\repo', '/'])
    assert.deepEqual(parsePairedPath(pairedPath('tnc_abc', path)), { pairing: 'tnc_abc', path })
  assert.deepEqual(parsePairedPath('paired://tnc_abc/C:'), { pairing: 'tnc_abc', path: 'C:\\' })
  assert.equal(parsePairedPath('paired://not a pairing/x'), null)
  assert.equal(parsePairedPath('ssh://build-box/home'), null)
  assert.equal(plainPathOf('paired://tnc_abc/C:/Users/dev/a.ts'), 'C:\\Users\\dev\\a.ts')
  assert.equal(isMachinePath('paired://tnc_abc/Users/dev'), true, 'never this computer’s')
  assert.equal(isPairedPath('ssh://build-box/home'), false)
  assert.throws(() => pairedPath('tnc_abc', 'relative/path'))
})

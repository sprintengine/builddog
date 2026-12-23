import assert from 'node:assert/strict'

import { test } from 'vitest'

import { compareItem, NO_BASE, type Base, type Checksum, type Step } from './compare'

const agreed = (checksum: Checksum): Base => ({ own: checksum, home: checksum })

// Every row of the table in docs/design/home-machine.md, then the no-base
// case, then the file that the two machines read back differently.
const rows: Array<[name: string, own: Checksum, base: Base, home: Checksum, step: Step]> = [
  ['nothing changed', 'a', agreed('a'), 'a', 'same'],
  ['both made the same change', 'b', agreed('a'), 'b', 'same'],
  ['both deleted it', null, agreed('a'), null, 'same'],
  ['only the home machine changed it', 'a', agreed('a'), 'b', 'take'],
  ['only the home machine deleted it', 'a', agreed('a'), null, 'take'],
  ['only this desktop changed it', 'b', agreed('a'), 'a', 'send'],
  ['only this desktop deleted it', null, agreed('a'), 'a', 'send'],
  ['both changed it', 'b', agreed('a'), 'c', 'replace'],
  ['this desktop changed what the home machine deleted', 'b', agreed('a'), null, 'replace'],
  ['the home machine changed what this desktop deleted', null, agreed('a'), 'b', 'replace'],

  ['no base, and neither has it', null, NO_BASE, null, 'same'],
  ['no base, and both have the same', 'a', NO_BASE, 'a', 'same'],
  ['no base, and only this desktop has it', 'a', NO_BASE, null, 'send'],
  ['no base, and only the home machine has it', null, NO_BASE, 'a', 'take'],
  ['no base, and the two differ', 'a', NO_BASE, 'b', 'replace'],

  ['reads back differently, and settled', 'a', { own: 'a', home: 'b' }, 'b', 'same'],
  ['reads back differently, then changed here', 'c', { own: 'a', home: 'b' }, 'b', 'send'],
  ['reads back differently, then changed at home', 'a', { own: 'a', home: 'b' }, 'c', 'take'],
  ['reads back differently, then changed on both', 'c', { own: 'a', home: 'b' }, 'd', 'replace'],
  ['is nothing here once it is read back', null, { own: null, home: 'b' }, 'b', 'same'],
]

test.each(rows)('%s', (_name, own, base, home, step) => {
  assert.equal(compareItem(own, base, home), step)
})

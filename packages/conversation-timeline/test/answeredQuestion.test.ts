import { expect, test } from 'vitest'

import { parseOptionLabel, readAnsweredQuestion } from '../src/answeredQuestion.js'

const options = [{ label: 'Red' }, { label: 'Red, dark' }, { label: 'Blue' }]
const read = (answer: string, multiSelect: boolean) => {
  const { picked, words } = readAnsweredQuestion({ options, multiSelect }, answer)
  return [picked.map((option) => option.label), words]
}

test('one pick, or the person’s own words', () => {
  expect(read('Red, dark', false)).toEqual([['Red, dark'], ''])
  expect(read('Red, but only the door', false)).toEqual([[], 'Red, but only the door'])
})

test('several picks and words, where a label holds a comma', () => {
  expect(read('Blue, Red, dark', true)).toEqual([['Red, dark', 'Blue'], ''])
  expect(read('Red, Blue, and teal, maybe', true)).toEqual([['Red', 'Blue'], 'and teal, maybe'])
})

test('a suggested option loses its suffix, and a label of many spaces takes no time', () => {
  expect(parseOptionLabel('OAuth  (Recommended) ')).toEqual({ text: 'OAuth', recommended: true })
  expect(parseOptionLabel('(Recommended)')).toEqual({ text: '(Recommended)', recommended: false })
  const long = `a${'\t'.repeat(200_000)}b`
  const started = performance.now()
  expect(parseOptionLabel(long)).toEqual({ text: long, recommended: false })
  expect(performance.now() - started).toBeLessThan(500)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { componentProblems, exportedComponents } from './component-coverage.mjs'

const ui = [
  { file: 'ui/Chip.tsx', source: "export const CHIP_CLASS = 'chip'\nexport function Chip() {}\nfunction Inner() {}" },
]
const specimen = (covers, body) => ({
  file: 'marks.tsx',
  source: `import { Chip } from 'ui/Chip'\nexport const specimens = [\n  {\n    name: 'Chip',\n    covers: [${covers}],\n    cells: { default: () => ${body} },\n  },\n]`,
})
const problems = (specimens, excused = []) => componentProblems(ui, specimens, new Set(excused)).problems

test('only what a file exports as a component counts', () => {
  assert.deepEqual(exportedComponents(ui[0].source), ['Chip'])
  assert.deepEqual(exportedComponents('export default function Palette() {}\nexport function useChip() {}'), [
    'Palette',
  ])
})

test('a component is in a specimen, or is excused', () => {
  assert.deepEqual(problems([specimen("'Chip'", '<Chip />')]), [])
  assert.deepEqual(problems([]), ['Chip (ui/Chip.tsx) is in no specimen'])
  assert.deepEqual(problems([], ['Chip']), [])
})

test('a claim that is not true is refused', () => {
  assert.match(problems([specimen("'Chip'", 'null')])[0], /covers Chip and never draws it/)
  assert.match(problems([specimen("'Chip', 'Gone'", '<Chip />')])[0], /covers Gone, which .* does not export/)
  assert.match(problems([specimen("'Chip'", '<Chip />')], ['Chip'])[0], /excuses Chip, which has a specimen/)
  assert.match(problems([specimen("'Chip'", '<Chip />')], ['Gone'])[0], /excuses Gone, which is gone/)
})

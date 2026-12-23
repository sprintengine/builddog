// A Timeline as an author meets it: bound to the panel's model, said in a
// scenario's summary, selected by a test, and refused with a sentence when its
// items cannot be drawn.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import { parseComponentTree } from '../src/components/tree.js'
import { action, bind, definePanel, Timeline, type TimelineItem } from '../src/surfaces/index.js'
import { runSurfaceScenario } from '../src/testing-surfaces.js'
import type { FakeMainHost } from '../src/testing.js'

const MANIFEST = {
  id: 'builds',
  contributes: { panels: [{ id: 'builds', title: 'Builds', ui: 'surface' as const }] },
}

const work: TimelineItem[] = [
  { key: 'build', title: 'Build', state: 'done' },
  { key: 'side', kind: 'branch', title: 'Side line', state: 'running' },
  { key: 'test', branch: 'side', title: 'Test', state: 'running', startedAt: 1_000 },
]

const activateWith = (items: TimelineItem[]) => (host: FakeMainHost['host']) => {
  host.registerPanels([
    definePanel({
      id: 'builds',
      layout: Timeline({
        label: 'Builds',
        items: bind('/work'),
        selected: bind('/view/step'),
        onSelect: action('open'),
      }),
      load: () => ({ work: items }),
      actions: { open: () => {} },
    }),
  ])
}

/** What the checker says of a Timeline with these items: null when it is drawn. */
function warned(items: unknown): string | null {
  const parsed = parseComponentTree({ type: 'Timeline', props: { label: 'Builds', items }, children: [] })
  if (!parsed.ok) return parsed.error
  return parsed.warnings[0] ?? null
}

test('a check scenario says what a timeline holds', async () => {
  const result = await runSurfaceScenario(activateWith(work), 'builds', {}, { manifest: MANIFEST })
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.warnings, [])
  assert.equal(result.summary.length, 1)
  assert.match(result.summary[0]!, /^timeline "Builds": 3 items/u)
})

test('2000 items are drawn, and one more is a placeholder that says what to do', () => {
  const many = (count: number) => Array.from({ length: count }, (_, at) => ({ key: `i${at}`, title: 'x' }))
  assert.equal(warned(many(2000)), null)
  assert.match(warned(many(2001))!, /2001 items, and a timeline draws at most 2000/u)
})

test('a key used twice is refused, and a branch that does not exist is not', () => {
  assert.match(warned([work[0], work[0]])!, /two of its items have the key "build"/u)
  assert.equal(warned([{ key: 'a', title: 'A', branch: 'nowhere' }]), null)
})

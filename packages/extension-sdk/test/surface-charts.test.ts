// Charts, stats, sparklines and steps as an author meets them: bound to the
// panel's model, drawn by the headless viewer as `check` draws a scenario, and
// said in the scenario's summary. Records that do not fit the series are a
// placeholder with a sentence, and a layout that writes such records as
// themselves is refused by definePanel.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import { bind, Chart, definePanel, Sparkline, Stack, Stat, Steps } from '../src/surfaces/index.js'
import { runSurfaceScenario } from '../src/testing-surfaces.js'
import type { FakeMainHost } from '../src/testing.js'

const MANIFEST = {
  id: 'stats',
  contributes: { panels: [{ id: 'stats', title: 'Stats', ui: 'surface' as const }] },
}

const layout = Stack({
  gap: 'md',
  children: [
    Stat({ label: 'Merged', value: bind('/merged'), change: bind('/change'), caption: 'since last week' }),
    Sparkline({ label: 'Merged by day', values: bind('/trend') }),
    Chart({
      label: 'Pull requests',
      kind: 'bar',
      stacked: true,
      data: bind('/days'),
      x: 'day',
      series: [
        { key: 'opened', label: 'Opened' },
        { key: 'merged', label: 'Merged' },
      ],
    }),
    Steps({ label: 'Release', steps: bind('/release') }),
  ],
})

function activateWith(model: Record<string, unknown>) {
  return (host: FakeMainHost['host']) => {
    host.registerPanels([definePanel({ id: 'stats', layout, load: () => model })])
  }
}

const model = {
  merged: 12,
  change: 3,
  trend: [1, 4, 2, 5],
  days: [
    { day: 'Mon', opened: 4, merged: 2 },
    { day: 'Tue', opened: 7, merged: 5 },
  ],
  release: [
    { key: 'build', label: 'Build', state: 'done' },
    { key: 'sign', label: 'Sign', state: 'current' },
  ],
}

test('a check scenario says what each chart and figure draws', async () => {
  const result = await runSurfaceScenario(activateWith(model), 'stats', {}, { manifest: MANIFEST })
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.summary, [
    'stat "Merged": 12, change +3',
    'sparkline "Merged by day": 4 values, last 5',
    'stacked bar chart "Pull requests": Opened, Merged; 2 records',
    'steps "Release": Build done, Sign current',
  ])
})

test('records that do not fit the series are a placeholder, and the warning says what to change', async () => {
  const broken = { ...model, days: [{ day: 'Mon', opened: '4' }] }
  const result = await runSurfaceScenario(activateWith(broken), 'stats', {}, { manifest: MANIFEST })
  assert.deepEqual(result.warnings, [
    'Chart: data[0].opened is "4", and a series value is a number, or null for none; showing a placeholder',
  ])
  assert.ok(result.summary.includes('placeholder: Chart'))
})

test('a layout whose literal records do not fit refuses at definePanel, naming the chart', () => {
  assert.throws(
    () =>
      definePanel({
        id: 'stats',
        layout: Stack({
          children: [
            Chart({
              id: 'week',
              label: 'Week',
              data: [{ opened: 1 }],
              x: 'day',
              series: [{ key: 'opened', label: 'Opened' }],
            }),
          ],
        }),
      }),
    { message: 'Chart "week": data[0] has no "day", the field that x names.' },
  )
})

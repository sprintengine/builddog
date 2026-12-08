// @vitest-environment jsdom
// Charts and figures as the window draws them: one path for each series, a
// marker of its own shape at the end of each line, a legend from two series,
// and the same records in a table that only a screen reader reads. A chart
// whose records do not fit its series is a placeholder with a sentence.

import { afterEach, expect, test } from 'vitest'

import { parseComponentTree } from '../../../../../../packages/extension-sdk/src/components/tree'
import { draw, key, n, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  drawn?.unmount()
  drawn = null
})

const data = [
  { day: 'Mon', opened: 4, merged: 2 },
  { day: 'Tue', opened: 7, merged: null },
  { day: 'Wed', opened: 5, merged: 6 },
]
const series = [
  { key: 'opened', label: 'Opened' },
  { key: 'merged', label: 'Merged' },
]

test('a line chart draws a path and an end marker for each series, a legend, and a table of its records', () => {
  drawn = draw(n('Chart', { label: 'Pull requests', data, x: 'day', series, unit: 'PRs' }))
  const svg = drawn.host.querySelector('[aria-roledescription="chart"] svg')!
  const paths = [...svg.querySelectorAll('path')]
  // A line and a marker for each series: four paths, whatever the number of records.
  expect(paths).toHaveLength(4)
  expect(paths.map((path) => path.getAttribute('stroke') ?? path.getAttribute('fill'))).toContain('var(--chart-2)')
  // The merged line breaks where its value is missing.
  expect(paths[2]!.getAttribute('d')!.match(/M/gu)).toHaveLength(2)
  expect(drawn.host.querySelector('ul')!.textContent).toBe('OpenedMerged')
  const table = drawn.host.querySelector('table')!
  expect(table.className).toContain('sr-only')
  expect(table.querySelector('caption')!.textContent).toBe('Pull requests')
  const rows = [...table.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
  expect(rows).toEqual([
    ['Mon', '4 PRs', '2 PRs'],
    ['Tue', '7 PRs', 'No value'],
    ['Wed', '5 PRs', '6 PRs'],
  ])
})

test('one series has no legend, and the arrow keys move a readout of every series through the records', () => {
  drawn = draw(n('Chart', { label: 'Opened', kind: 'area', data, x: 'day', series: [series[0]] }))
  expect(drawn.host.querySelector('ul')).toBeNull()
  const plot = drawn.host.querySelector('[aria-roledescription="chart"]') as HTMLElement
  expect(plot.getAttribute('aria-label')).toBe('Opened. The arrow keys move through its points.')
  key(plot, 'Home')
  expect(drawn.host.querySelector('[role="status"]')!.textContent).toContain('Mon4Opened')
  key(plot, 'ArrowRight')
  expect(drawn.host.querySelector('[role="status"]')!.textContent).toContain('Tue7Opened')
})

test('stacked bars draw one path for each series, and the readout adds a total', () => {
  drawn = draw(n('Chart', { label: 'Pull requests', kind: 'bar', stacked: true, data, x: 'day', series }))
  const svg = drawn.host.querySelector('[aria-roledescription="chart"] svg')!
  expect(svg.querySelectorAll('path')).toHaveLength(2)
  const plot = drawn.host.querySelector('[aria-roledescription="chart"]') as HTMLElement
  key(plot, 'End')
  expect(drawn.host.querySelector('[role="status"]')!.textContent).toContain('11Total')
})

test('records that do not fit the series draw a placeholder, with a sentence that says what to change', () => {
  const missing = parseComponentTree(n('Chart', { label: 'L', data: [{ opened: 1 }], x: 'day', series }))
  expect(missing.ok && missing.tree?.type).toBe('Unsupported')
  expect(missing.ok && missing.warnings).toEqual([
    'Chart: data[0] has no "day", the field that x names; showing a placeholder',
  ])
  const text = parseComponentTree(n('Chart', { label: 'L', data: [{ day: 'Mon', opened: '4' }], x: 'day', series }))
  expect(text.ok && text.warnings).toEqual([
    'Chart: data[0].opened is "4", and a series value is a number, or null for none; showing a placeholder',
  ])
  const nine = Array.from({ length: 9 }, (_, index) => ({ key: `s${index}`, label: `S${index}` }))
  const many = parseComponentTree(n('Chart', { label: 'L', data: [], x: 'day', series: nine }))
  expect(many.ok && many.warnings[0]).toContain('it has 9 series, and a chart draws at most 8')
})

test('a stat shows its value, its unit and its change with the direction in a glyph as well as a sign', () => {
  drawn = draw(
    n('Stat', { label: 'Review time', value: 1284.5, unit: 'h', change: -0.6, tone: 'success', caption: 'this week' }),
  )
  expect(drawn.host.textContent).toBe('Review time1,284.5h−0.6this week')
  expect(drawn.host.querySelectorAll('svg')).toHaveLength(1)
})

test('a sparkline is one line with a name that says its range', () => {
  drawn = draw(n('Sparkline', { label: 'Open', values: [3, null, 5, 2], area: true }))
  const svg = drawn.host.querySelector('svg[role="img"]')!
  expect(svg.getAttribute('aria-label')).toBe('Open: 3 values, from 3 to 2, lowest 2, highest 5')
  expect(svg.querySelectorAll('path')).toHaveLength(2)
})

test('steps are an ordered list that says each state in words, and marks the current one', () => {
  drawn = draw(
    n('Steps', {
      label: 'Release',
      steps: [
        { key: 'a', label: 'Build', state: 'done' },
        { key: 'b', label: 'Sign', state: 'current', description: 'Waiting' },
        { key: 'c', label: 'Publish', state: 'pending' },
      ],
    }),
  )
  const list = drawn.host.querySelector('ol')!
  expect(list.getAttribute('aria-label')).toBe('Release')
  const items = [...list.querySelectorAll('li')]
  expect(items.map((item) => item.textContent)).toEqual([
    'Build, Done',
    'Sign, In progressWaiting',
    'Publish, Not started',
  ])
  expect(items[1]!.getAttribute('aria-current')).toBe('step')
  expect(items.map((item) => item.querySelector('[data-component-icon]')!.getAttribute('data-component-icon'))).toEqual(
    ['lifecycle-done', 'lifecycle-in-progress', 'lifecycle-todo'],
  )
})

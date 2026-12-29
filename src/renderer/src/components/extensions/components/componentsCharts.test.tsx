// @vitest-environment jsdom
// Charts and figures as the window draws them: one path for each series, a
// marker of its own shape at the end of each line, a legend from two series,
// and the same records in a table that only a screen reader reads. A chart
// whose records do not fit its series is a placeholder with a sentence.

import { afterEach, expect, test } from 'vitest'

import { parseComponentTree } from '../../../../../../packages/extension-sdk/src/components/tree'
import { chartTicks } from './componentsCharts'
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

test('charts of one scaleGroup and unit share the scale that fits the largest, and the others keep their own', () => {
  const chart = (label: string, top: number, more: object = {}) =>
    n('Chart', {
      label,
      data: [{ x: 1, v: top }],
      x: 'x',
      series: [{ key: 'v', label }],
      unit: '%',
      height: 'sm',
      ...more,
    })
  const group = { scaleGroup: 'cpu' }
  drawn = draw(
    n('Stack', {}, [
      n('Stack', {}, [chart('First machine', 80, group)]),
      chart('Second machine', 4, group),
      chart('Another unit', 4, { ...group, unit: 'MB' }),
      chart('No group', 4),
    ]),
  )
  const top = [...drawn.host.querySelectorAll('[aria-roledescription="chart"]')].map((plot) =>
    plot.querySelector('svg path[stroke]')!.getAttribute('d'),
  )
  expect(top[1]).not.toBe(top[2])
  expect(top[2]).toBe(top[3])
  expect(drawn.host.textContent!.match(/80/gu)!.length).toBeGreaterThanOrEqual(2)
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

test('a chart and a sparkline refuse more than 5000 records, with a sentence that says what to do', () => {
  const records = Array.from({ length: 5001 }, (_, index) => ({ day: index, opened: 1 }))
  const chart = parseComponentTree(n('Chart', { label: 'L', data: records, x: 'day', series }))
  expect(chart.ok && chart.warnings[0]).toContain('it has 5001 records, and a chart draws at most 5000')
  const spark = parseComponentTree(n('Sparkline', { label: 'L', values: records.map(() => 1) }))
  expect(spark.ok && spark.warnings[0]).toContain('it has 5001 values, and a sparkline draws at most 5000')
})

/** The labels down the value axis, from the top; the last span only sizes the column. */
function tickLabels(host: HTMLElement): string[] {
  const column = host.querySelector('[aria-roledescription="chart"]')!.previousElementSibling!
  return [...column.querySelectorAll('span.absolute')].map((span) => span.textContent ?? '')
}

test('ticks are counted from the bottom, so the zero line is 0 and keeps its stronger rule', () => {
  // Subtracting 0.08 four times from 0.32 leaves a remainder below zero.
  const ticks = chartTicks({ bottom: 0, top: 0.32, step: 0.08 })
  expect(ticks).toEqual([0.32, 0.24, 0.16, 0.08, 0])
  expect(Object.is(ticks.at(-1), 0)).toBe(true)
  expect(chartTicks({ bottom: -0.3, top: 0.3, step: 0.1 })).toEqual([0.3, 0.2, 0.1, 0, -0.1, -0.2, -0.3])
  drawn = draw(n('Chart', { label: 'Rate', data: [{ day: 'Mon', v: 0.3 }], x: 'day', series: [series[0]] }))
  expect(tickLabels(drawn.host).at(-1)).toBe('0')
  const svg = drawn.host.querySelector('[aria-roledescription="chart"] svg')!
  expect(svg.querySelectorAll('line[stroke="var(--border-default)"]')).toHaveLength(1)
})

test('small values keep the digits that tell them apart, and a numeric x has no thousands separator', () => {
  const small = (high: number) =>
    draw(
      n('Chart', {
        label: 'L',
        data: [
          { year: 2024, v: 0 },
          { year: 2025, v: high },
        ],
        x: 'year',
        series: [{ key: 'v', label: 'V' }],
      }),
    )
  drawn = small(0.004)
  expect(tickLabels(drawn.host)).toEqual(['0.004', '0.003', '0.002', '0.001', '0'])
  const rows = [...drawn.host.querySelectorAll('tbody tr')].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  )
  expect(rows).toEqual([
    ['2024', '0'],
    ['2025', '0.004'],
  ])
  expect(drawn.host.querySelector('.h-4')!.textContent).toBe('20242025')
  drawn.unmount()
  drawn = small(0.05)
  expect(tickLabels(drawn.host)).toEqual(['0.06', '0.045', '0.03', '0.015', '0'])
  drawn.unmount()
  drawn = draw(n('Stat', { label: 'Error rate', value: 0.0034, change: 0.0012 }))
  expect(drawn.host.textContent).toBe('Error rate0.0034+0.0012')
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

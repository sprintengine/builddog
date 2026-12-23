// @vitest-environment jsdom
// The Timeline as a person uses it: what each item says, the keys, folding,
// and which rows are drawn again when the items change. jsdom lays nothing
// out, so a row's place on the screen is the business of the layout's own test.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { TimelineItemData } from '../../../../../packages/extension-sdk/src/components/catalog'
import { Timeline, timelineColumnWidth, timelineFitsGraph, type TimelineLayout } from './Timeline'

const items: TimelineItemData[] = [
  { key: 'ask', kind: 'note', title: 'Ship it' },
  {
    key: 'build',
    title: 'Build',
    description: 'Ran 3 commands',
    icon: 'terminal',
    state: 'done',
    startedAt: 0,
    endedAt: 65_000,
  },
  { key: 'side', kind: 'branch', title: 'Side line', state: 'done' },
  { key: 'test', branch: 'side', title: 'Test', state: 'failed', added: 118, removed: 45 },
  { key: 'gone', title: 'Wait longer', state: 'abandoned' },
  { key: 'now', title: 'Run again', state: 'running' },
  { key: 'later', title: 'Publish', state: 'pending' },
]

let host: HTMLElement
let root: Root
const onSelect = vi.fn<(key: string) => void>()
const renderIcon = (name: string) => <i data-icon={name} />

function render(
  props: {
    items?: TimelineItemData[]
    selected?: string
    layout?: TimelineLayout
    follow?: boolean
    maxHeight?: number
  } = {},
) {
  act(() =>
    root.render(
      <Timeline
        label="Release"
        items={props.items ?? items}
        selected={props.selected ?? ''}
        onSelect={onSelect}
        layout={props.layout ?? 'auto'}
        follow={props.follow}
        maxHeight={props.maxHeight}
        renderIcon={renderIcon}
      />,
    ),
  )
}
const tree = () => host.querySelector<HTMLElement>('[role="tree"]')!
const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')]
const row = (title: string) => rows().find((each) => each.textContent.includes(title))!
const active = () => document.getElementById(tree().getAttribute('aria-activedescendant')!)!.textContent
const press = (key: string) =>
  act(() => {
    tree().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
const click = (element: Element) =>
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  onSelect.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test('each item says how it stands in words, and what changed', () => {
  render()
  expect(tree().getAttribute('aria-label')).toBe('Release')
  expect(row('Build').textContent).toBe('Build, DoneRan 3 commands1m 5s')
  expect(row('Test').textContent).toContain('Failed')
  expect(row('Test').querySelector('[aria-label="118 lines added, 45 lines removed"]')).not.toBeNull()
  expect(row('Wait longer').textContent).toContain('Abandoned')
  expect(row('Wait longer').querySelector('.line-through')!.textContent).toBe('Wait longer')
  expect(row('Run again').querySelector('[aria-label="Running"]')).not.toBeNull()
  expect(row('Publish').querySelector('[aria-label="Not started"]')).not.toBeNull()
  expect(row('Ship it').textContent).toBe('Ship it')
})

test('the arrow keys move, fold and unfold as in a tree, and Enter selects', () => {
  render()
  press('ArrowDown')
  press('ArrowDown')
  expect(active()).toContain('Side line')
  press('ArrowLeft')
  expect(row('Side line').getAttribute('aria-expanded')).toBe('false')
  expect(row('Test')).toBeUndefined()
  press('ArrowRight')
  press('ArrowRight')
  expect(active()).toContain('Test')
  expect(row('Test').getAttribute('aria-level')).toBe('2')
  press('ArrowLeft')
  expect(active()).toContain('Side line')
  press('End')
  press('Enter')
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('later')
  press('Home')
  expect(active()).toContain('Ship it')
})

test('a press selects an item, and a press on a header’s chevron folds it alone', () => {
  render()
  click(row('Build'))
  expect(onSelect).toHaveBeenLastCalledWith('build')
  click(host.querySelector('[data-timeline-fold]')!)
  expect(onSelect).toHaveBeenCalledTimes(1)
  expect(row('Test')).toBeUndefined()
  expect(host.querySelector('[data-timeline-fold]')!.getAttribute('aria-label')).toBe('Expand Side line')
})

test('a selection from outside opens the branch that hides it and brings it into view', () => {
  const scrolled = vi.fn<(this: HTMLElement) => void>()
  HTMLElement.prototype.scrollIntoView = scrolled
  render({ selected: 'build' })
  expect(scrolled).not.toHaveBeenCalled()
  click(host.querySelector('[data-timeline-fold]')!)
  scrolled.mockClear()
  render({ selected: 'test' })
  expect(row('Test').getAttribute('aria-selected')).toBe('true')
  expect(scrolled.mock.contexts.at(-1)).toBe(row('Test'))
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

test('the graph is drawn when it is asked for, or when something branches and there is room', () => {
  render({ layout: 'graph' })
  expect(tree().dataset.timeline).toBe('graph')
  expect(rows()).toHaveLength(items.length)
  render({ layout: 'list' })
  expect(tree().dataset.timeline).toBe('list')
  expect(timelineFitsGraph(1, 2000)).toBe(false)
  expect(timelineFitsGraph(2, 419)).toBe(false)
  expect(timelineFitsGraph(2, 420)).toBe(true)
  expect(timelineColumnWidth(2, 5000)).toBe(280)
  expect(timelineColumnWidth(4, 300)).toBe(200)
})

test('the graph is read in the order of the arrow keys, each branch together, and the list needs no help', () => {
  const side: TimelineItemData[] = [
    { key: 'a', title: 'A' },
    { key: 'x', kind: 'branch', title: 'X' },
    { key: 'y', kind: 'branch', title: 'Y' },
    { key: 'x1', branch: 'x', title: 'X1' },
    { key: 'y1', branch: 'y', title: 'Y1' },
    { key: 'b', title: 'B' },
  ]
  const read = () =>
    tree()
      .getAttribute('aria-owns')!
      .split(' ')
      .map((id) => document.getElementById(id)!.textContent)
  render({ items: side, layout: 'graph' })
  expect(rows().map((each) => each.textContent)).toEqual(['A', 'X', 'Y', 'X1', 'Y1', 'B'])
  expect(read()).toEqual(['A', 'X', 'X1', 'Y', 'Y1', 'B'])
  const walked = [active()]
  for (let step = 1; step < side.length; step++) {
    press('ArrowDown')
    walked.push(active())
  }
  expect(walked).toEqual(read())
  click(host.querySelector('[data-timeline-fold]')!)
  expect(read()).toEqual(['A', 'X', 'Y', 'Y1', 'B'])
  render({ items: side, layout: 'list' })
  expect(tree().hasAttribute('aria-owns')).toBe(false)
})

test('data that is wrong is drawn all the same', () => {
  render({
    items: [
      { key: 'a', kind: 'branch', branch: 'b', title: 'A' },
      { key: 'b', kind: 'branch', branch: 'a', title: 'B' },
      { key: 'c', branch: 'nowhere', title: 'C' },
      { key: 'c', title: 'Again' },
    ],
  })
  expect(rows()).toHaveLength(3)
  render({ items: [] })
  expect(rows()).toHaveLength(0)
  expect(tree().hasAttribute('tabindex')).toBe(false)
})

test('at two thousand items, one more draws its own row and leaves the others alone', () => {
  const many = (count: number): TimelineItemData[] =>
    Array.from({ length: count }, (_, at) => ({
      key: `i${at}`,
      title: `Step ${at}`,
      icon: 'edit',
      state: 'done' as const,
    }))
  const icons = vi.fn(renderIcon)
  const draw = (count: number) =>
    act(() =>
      root.render(<Timeline label="Many" items={many(count)} selected="" onSelect={onSelect} renderIcon={icons} />),
    )
  draw(1999)
  expect(icons).toHaveBeenCalledTimes(1999)
  icons.mockClear()
  // Every item is a new object, as it is when the panel's data changes.
  draw(2000)
  expect(rows()).toHaveLength(2000)
  expect(icons).toHaveBeenCalledTimes(1)
})

test('a time stands on the title’s line, unless a card has something to say under it', () => {
  const times = { startedAt: 0, endedAt: 11_000 }
  render({
    items: [
      { key: 'read', title: 'Read 2 files', icon: 'file', state: 'done', ...times },
      { key: 'ran', title: 'Ran it', icon: 'terminal', description: 'Ran 1 command', ...times },
      { key: 'side', kind: 'branch', title: 'Side line', state: 'failed', description: 'No answer', ...times },
    ],
  })
  /** What stands beside the title, and what stands under it. */
  const lines = (title: string) => {
    const head = [...row(title).querySelectorAll('span')].findLast((each) => each.textContent === title)!.parentElement!
    return [head.textContent, head.nextElementSibling?.textContent]
  }
  expect(lines('Read 2 files')).toEqual(['Read 2 files, Done11s', undefined])
  expect(row('Read 2 files').querySelector('[data-icon="file"]')).not.toBeNull()
  expect(lines('Ran it')).toEqual(['Ran it', 'Ran 1 command11s'])
  expect(lines('Side line')).toEqual(['Side line11s', 'FailedNo answer'])
})

test('clearing the selection moves neither the view nor the keyboard', () => {
  const reveal = vi.fn()
  HTMLElement.prototype.scrollIntoView = reveal
  render()
  render({ selected: 'now' })
  expect(reveal).toHaveBeenCalledTimes(1)
  render({ selected: '' })
  expect(reveal).toHaveBeenCalledTimes(1)
  expect(active()).toContain('Run again')
  render({ selected: 'no such item' })
  expect(reveal, 'an item that is not there cannot be shown').toHaveBeenCalledTimes(1)
  render({ selected: 'build' })
  expect(reveal).toHaveBeenCalledTimes(2)
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

test('with follow, a fold that leaves the end in view goes on following, and one that puts it out of view does not', async () => {
  // jsdom lays nothing out: a view of 650 onto rows of 100 each.
  const size = (name: 'clientHeight' | 'scrollHeight', get: () => number) =>
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get })
  size('clientHeight', () => 650)
  size('scrollHeight', () => rows().length * 100)
  const frames = () =>
    act(async () => {
      for (let frame = 0; frame < 3; frame++) await new Promise((done) => requestAnimationFrame(done))
    })
  const chevron = () => row('Side line').querySelector('[data-timeline-fold]')!
  try {
    const more = (count: number) => [
      ...items,
      ...Array.from({ length: count }, (_, index) => ({ key: `x${index}`, title: `X ${index}` })),
    ]
    render({ follow: true, maxHeight: 650, items: items.slice(0, 6) })
    // Everything fits before the fold and after it, so nothing scrolls.
    click(chevron())
    await frames()
    expect(tree().scrollTop).toBe(0)
    render({ follow: true, maxHeight: 650, items: more(3) })
    expect(tree().scrollTop, 'nine rows, with one of them folded away').toBe(250)

    // Opened again, its row puts the end out of view. The header stays where it is, and new items do not move it.
    click(chevron())
    await frames()
    expect(tree().scrollTop).toBe(250)
    render({ follow: true, maxHeight: 650, items: more(5) })
    expect(tree().scrollTop).toBe(250)
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

test('with follow it opens at its newest item, and stays there until the person scrolls up', () => {
  // jsdom lays nothing out: a view of 200 onto rows of 100 each.
  const size = (name: 'clientHeight' | 'scrollHeight', get: () => number) =>
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get })
  size('clientHeight', () => 200)
  size('scrollHeight', () => rows().length * 100)
  try {
    const scrollTo = (top: number) => {
      tree().scrollTop = top
      tree().dispatchEvent(new Event('scroll'))
    }
    render({ maxHeight: 200 })
    expect(tree().scrollTop, 'without follow it opens at its first item').toBe(0)
    act(() => root.unmount())
    root = createRoot(host)

    render({ maxHeight: 200, follow: true })
    expect(tree().scrollTop).toBe(500)
    const more = [...items, { key: 'x', title: 'X' }]
    render({ maxHeight: 200, follow: true, items: more })
    expect(tree().scrollTop).toBe(600)
    scrollTo(300)
    render({ maxHeight: 200, follow: true, items: [...more, { key: 'y', title: 'Y' }] })
    expect(tree().scrollTop).toBe(300)
    scrollTo(700)
    render({ maxHeight: 200, follow: true, items: [...more, { key: 'y', title: 'Y' }, { key: 'z', title: 'Z' }] })
    expect(tree().scrollTop).toBe(800)
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

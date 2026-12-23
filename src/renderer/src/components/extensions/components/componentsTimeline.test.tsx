// @vitest-environment jsdom
// A surface panel's Timeline: the selection follows the edit protocol, as a
// Tree's does, and items that cannot be drawn leave the rest of the panel be.

import { afterEach, expect, test } from 'vitest'

import { cb, click, draw, n, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  drawn?.unmount()
  drawn = null
})

const items = [
  { key: 'a', title: 'First', icon: 'edit', state: 'done' },
  { key: 'b', title: 'Second', state: 'done' },
]
const selected = () => drawn!.host.querySelector('[aria-selected="true"]')?.textContent ?? null
const row = (title: string) =>
  [...drawn!.host.querySelectorAll('[role="treeitem"]')].find((each) => each.textContent.includes(title))!

test('a press selects at once and reports the key, and the panel has the last word', () => {
  const node = (more: object) => n('Timeline', { label: 'Work', items, onSelect: cb('pick'), ...more })
  drawn = draw(node({ selected: 'a' }))
  click(row('Second'))
  expect(selected()).toContain('Second')
  expect(drawn.sent).toEqual([{ callback: 'pick', args: [{ key: 'b' }], edit: 1 }])
  drawn.draw(node({ selected: 'a' }))
  expect(selected()).toContain('Second')
  drawn.draw(node({ selected: 'a', $edit: 1 }))
  expect(selected()).toContain('First')
})

test('a panel that only sets the selection keeps it, and an inert one takes no press', () => {
  drawn = draw(n('Timeline', { label: 'Work', items, selected: 'a' }))
  click(row('Second'))
  expect(selected()).toContain('First')
  drawn.unmount()
  drawn = draw(n('Timeline', { label: 'Work', items, defaultSelected: 'a', onSelect: cb('pick') }), { inert: true })
  click(row('Second'))
  expect(selected()).toContain('First')
  expect(drawn.sent).toEqual([])
})

test('two items with one key draw a placeholder, and the panel beside it stays', () => {
  drawn = draw(
    n('Stack', {}, [n('Timeline', { label: 'Work', items: [items[0], items[0]] }), n('Text', {}, ['Beside'])]),
  )
  expect(drawn.host.querySelector('[role="tree"]')).toBeNull()
  expect(drawn.host.textContent).toContain('Beside')
})

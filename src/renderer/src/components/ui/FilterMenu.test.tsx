// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { FilterMenu, type FilterMenuGroup } from './FilterMenu'

// A one-value group may hold a flyout among its options: a row that opens its
// own list of the group's values. The row is ticked while the value is one of
// them, the arrow keys reach it, and a value picked in it is the group's.

let root: Root | null = null
let host: HTMLElement

function Menu({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  const groups: FilterMenuGroup[] = [
    {
      label: 'Scopes',
      labelHidden: true,
      value,
      defaultValue: 'uncommitted',
      onChange: setValue,
      items: [
        { value: 'uncommitted', label: 'Uncommitted' },
        { value: 'latest', label: 'Latest turn', hint: '12:41' },
      ],
    },
    {
      label: 'History',
      labelHidden: true,
      value,
      defaultValue: 'uncommitted',
      onChange: setValue,
      items: [
        {
          kind: 'flyout',
          value: 'commits',
          label: 'Commit',
          ariaLabel: 'Commits',
          items: [
            { value: 'commit:b', label: 'Second', hint: 'bbbbbbb' },
            { value: 'commit:a', label: 'First', hint: 'aaaaaaa' },
          ],
        },
      ],
    },
  ]
  return <FilterMenu ariaLabel="What to compare" groups={groups} />
}

async function render(initial: string) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<Menu initial={initial} />))
}

const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
const flyoutRow = () => document.querySelector<HTMLButtonElement>('[role="menu"] [aria-haspopup="menu"]')!
const press = (key: string) =>
  act(() => {
    ;(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
})

test('a value picked in a flyout is the group’s, and marks the filter active', async () => {
  await render('uncommitted')
  expect(trigger().getAttribute('aria-label')).toBe('What to compare')
  act(() => trigger().click())
  // The hint sits at the end of its row.
  expect(document.body.textContent).toContain('12:41')
  expect(flyoutRow().textContent).toContain('Commit')

  act(() => flyoutRow().click())
  const commits = document.querySelector('[role="menu"][aria-label="Commits"]')
  expect(commits).not.toBeNull()
  expect(commits!.textContent).toContain('bbbbbbb')
  const first = [...commits!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find((row) =>
    row.textContent?.includes('First'),
  )!
  act(() => first.click())

  expect(first.getAttribute('aria-checked')).toBe('true')
  expect(trigger().getAttribute('aria-label')).not.toBe('What to compare')
  expect(flyoutRow().closest('[data-selected-flyout="true"]')).not.toBeNull()
})

test('a flyout is bounded to the window and scrolls, so a long list of commits stays reachable', async () => {
  await render('uncommitted')
  act(() => trigger().click())
  act(() => flyoutRow().click())
  const commits = document.querySelector<HTMLElement>('[role="menu"][aria-label="Commits"]')!
  expect(commits.style.maxHeight).toBe('calc(-12px + 100vh)')
  expect(commits.style.overflowY).toBe('auto')
})

test('the arrow keys reach the flyout’s row, and opening on a value inside it lands there', async () => {
  await render('uncommitted')
  act(() => trigger().click())
  expect(document.activeElement?.textContent).toContain('Uncommitted')
  press('ArrowDown')
  expect(document.activeElement?.textContent).toContain('Latest turn')
  press('ArrowDown')
  expect(document.activeElement).toBe(flyoutRow())
  press('ArrowDown')
  expect(document.activeElement?.textContent).toContain('Uncommitted')
  act(() => trigger().click())
  act(() => root?.unmount())
  host.remove()

  await render('commit:b')
  act(() => trigger().click())
  expect(document.activeElement).toBe(flyoutRow())
})

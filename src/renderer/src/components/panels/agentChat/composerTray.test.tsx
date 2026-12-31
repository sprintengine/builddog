// @vitest-environment jsdom
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { OutlineButton } from '../../ui'
import { orderTrayNotices, resolveActiveTrayNoticeId } from '../../../../../shared/tray-notices'
import { ComposerTray, ComposerTrayRow } from './composerTray'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
})

const switcher = () => host.querySelector<HTMLButtonElement>('[data-tray-warning-switcher]')
const warningArea = () => host.querySelector<HTMLElement>('[data-tray-warning-area]')
const options = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="option"]'))

test('orderTrayNotices places errors before warnings while preserving order within each tone', () => {
  const ordered = orderTrayNotices([
    { id: 'w1', tone: 'warn' as const },
    { id: 'e1', tone: 'error' as const },
    { id: 'w2', tone: 'warn' as const },
    { id: 'e2', tone: 'error' as const },
  ])
  expect(ordered.map((entry) => entry.id)).toEqual(['e1', 'e2', 'w1', 'w2'])
})

test('resolveActiveTrayNoticeId surfaces newly arrived notices by severity without overriding later user picks', () => {
  const w1 = { id: 'w1', tone: 'warn' as const }
  const w2 = { id: 'w2', tone: 'warn' as const }
  const e1 = { id: 'e1', tone: 'error' as const }

  expect(resolveActiveTrayNoticeId([w1], null, new Set())).toBe('w1')
  // Initial mount with multiple warnings shows the first ordered warning.
  expect(resolveActiveTrayNoticeId([w1, w2], null, new Set())).toBe('w1')
  // A brand-new warning arriving later surfaces when no error is active.
  expect(resolveActiveTrayNoticeId([w1, w2], 'w1', new Set(['w1']))).toBe('w2')
  // A brand-new error surfaces immediately when a warning was showing.
  expect(resolveActiveTrayNoticeId([e1, w1, w2], 'w1', new Set(['w1', 'w2']))).toBe('e1')
  // A new warning does not steal focus from an active error.
  expect(resolveActiveTrayNoticeId([e1, w1, w2], 'e1', new Set(['e1', 'w1']))).toBe('e1')
  // Once seen, manually switching back to a warning is preserved.
  expect(resolveActiveTrayNoticeId([e1, w1, w2], 'w2', new Set(['e1', 'w1', 'w2']))).toBe('w2')
  // Dismissing the active item falls back to the first remaining notice.
  expect(resolveActiveTrayNoticeId([e1, w1], 'w2', new Set(['e1', 'w1', 'w2']))).toBe('e1')
  expect(resolveActiveTrayNoticeId([], 'e1', new Set(['e1']))).toBeNull()
})

test('a single warning renders without a dropdown switcher', () => {
  act(() =>
    root.render(
      <ComposerTray>
        <ComposerTrayRow tone="warn">mac-mini isn't responding. Showing the last synced messages.</ComposerTrayRow>
      </ComposerTray>,
    ),
  )
  expect(warningArea()).not.toBeNull()
  expect(host.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(1)
  expect(switcher()).toBeNull()
  expect(host.textContent).toContain("mac-mini isn't responding. Showing the last synced messages.")
})

test('multiple warnings unify into one warning area with a dropdown switcher instead of stacking', () => {
  const retry = vi.fn()
  const dismissFirst = vi.fn()
  const dismissSecond = vi.fn()

  function NestedWarning() {
    return (
      <ComposerTrayRow tone="warn" onDismiss={dismissFirst}>
        mac-mini can't be reached. Messages you send will queue and send once it reconnects.
      </ComposerTrayRow>
    )
  }

  act(() =>
    root.render(
      <ComposerTray>
        <NestedWarning />
        <ComposerTrayRow
          tone="warn"
          onDismiss={dismissSecond}
          actions={
            <OutlineButton size="xs" onClick={retry}>
              Reconnect
            </OutlineButton>
          }
        >
          mac-mini isn't responding. Showing the last synced messages.
        </ComposerTrayRow>
      </ComposerTray>,
    ),
  )

  // Only one active warning row is visible, never two stacked banners.
  expect(host.querySelectorAll('[data-tray-tone]')).toHaveLength(1)
  expect(host.textContent).toContain(
    "mac-mini can't be reached. Messages you send will queue and send once it reconnects.",
  )
  expect(host.textContent).not.toContain("mac-mini isn't responding. Showing the last synced messages.")

  // The switcher indicates 1/2 and opens a list of the other warning. The one
  // already shown above the list is not listed a second time.
  const toggle = switcher()!
  expect(toggle).not.toBeNull()
  expect(toggle.textContent).toContain('1/2')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')

  act(() => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  const items = options()
  expect(items).toHaveLength(1)
  expect(items[0].textContent).toContain("mac-mini isn't responding. Showing the last synced messages.")
  expect(warningArea()!.textContent!.split("mac-mini can't be reached.")).toHaveLength(2)

  // Selecting the second warning switches the single area to it and exposes its action.
  act(() => items[0].click())
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(switcher()?.textContent).toContain('2/2')
  expect(host.querySelectorAll('[data-tray-tone]')).toHaveLength(1)
  expect(host.textContent).toContain("mac-mini isn't responding. Showing the last synced messages.")
  expect(host.textContent).not.toContain("mac-mini can't be reached.")

  const reconnect = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Reconnect')!
  act(() => reconnect.click())
  expect(retry).toHaveBeenCalledOnce()

  const dismiss = host.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!
  act(() => dismiss.click())
  expect(dismissSecond).toHaveBeenCalledOnce()
  expect(dismissFirst).not.toHaveBeenCalled()
})

test('three warnings and an error show as one row, the error, with the other three in the switcher', () => {
  act(() =>
    root.render(
      <ComposerTray>
        <ComposerTrayRow tone="warn">mac-mini can't be reached.</ComposerTrayRow>
        <ComposerTrayRow tone="warn">Context 92% full.</ComposerTrayRow>
        <ComposerTrayRow tone="warn">The usage limit resets at 14:00.</ComposerTrayRow>
        <ComposerTrayRow tone="error">The turn stopped with an error.</ComposerTrayRow>
      </ComposerTray>,
    ),
  )
  expect(host.querySelectorAll('[data-tray-warning-area]')).toHaveLength(1)
  expect(host.querySelectorAll('[data-tray-tone]')).toHaveLength(1)
  expect(host.querySelector('[data-tray-tone]')?.getAttribute('data-tray-tone')).toBe('error')
  expect(host.textContent).toContain('The turn stopped with an error.')
  const toggle = switcher()!
  expect(toggle.textContent).toContain('1/4')
  act(() => toggle.click())
  expect(options().map((option) => option.getAttribute('data-tray-warning-option'))).toEqual(['warn', 'warn', 'warn'])
})

test('an error surfaces ahead of a warning and newly arriving errors take focus until switched', () => {
  function Harness() {
    const [showError, setShowError] = useState(false)
    return (
      <>
        <button type="button" data-trigger="" onClick={() => setShowError(true)}>
          Fail
        </button>
        <ComposerTray>
          <ComposerTrayRow tone="warn">Context 92% full</ComposerTrayRow>
          {showError ? <ComposerTrayRow tone="error">The provider is restarting.</ComposerTrayRow> : null}
        </ComposerTray>
      </>
    )
  }

  act(() => root.render(<Harness />))
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Context 92% full')
  expect(switcher()).toBeNull()

  act(() => host.querySelector<HTMLButtonElement>('[data-trigger]')!.click())
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('The provider is restarting.')
  expect(switcher()?.textContent).toContain('1/2')

  // Switching to the warning keeps it active until dismissed or resolved.
  act(() => switcher()!.click())
  act(() => options()[0].click())
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Context 92% full')
  expect(switcher()?.textContent).toContain('2/2')
})

test('dismissing one of two warnings drops the dropdown control and shows the remaining warning', () => {
  function Harness() {
    const [first, setFirst] = useState(true)
    const [second, setSecond] = useState(true)
    return (
      <ComposerTray>
        {first ? (
          <ComposerTrayRow tone="warn" onDismiss={() => setFirst(false)}>
            First warning
          </ComposerTrayRow>
        ) : null}
        {second ? (
          <ComposerTrayRow tone="warn" onDismiss={() => setSecond(false)}>
            Second warning
          </ComposerTrayRow>
        ) : null}
      </ComposerTray>
    )
  }

  act(() => root.render(<Harness />))
  expect(switcher()?.textContent).toContain('1/2')

  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click())
  expect(switcher()).toBeNull()
  expect(host.textContent).toContain('Second warning')

  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click())
  expect(warningArea()).toBeNull()
})

test('keyboard navigation opens, moves through options, and Escape closes the dropdown', () => {
  act(() =>
    root.render(
      <ComposerTray>
        <ComposerTrayRow tone="warn">Warning A</ComposerTrayRow>
        <ComposerTrayRow tone="warn">Warning B</ComposerTrayRow>
        <ComposerTrayRow tone="warn">Warning C</ComposerTrayRow>
        <ComposerTrayRow tone="warn">Warning D</ComposerTrayRow>
      </ComposerTray>,
    ),
  )

  const toggle = switcher()!
  act(() => toggle.focus())
  act(() => {
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  const list = host.querySelector<HTMLElement>('[role="listbox"]')!
  expect(options().map((option) => option.textContent)).toEqual(['Warning B', 'Warning C', 'Warning D'])
  expect(document.activeElement).toBe(options()[0])

  act(() => {
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  })
  expect(document.activeElement).toBe(options()[1])

  act(() => {
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
  })
  expect(document.activeElement).toBe(options()[2])

  act(() => {
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
})

test('neutral rows and grouped message rows remain outside the single warning area', () => {
  act(() =>
    root.render(
      <ComposerTray>
        <ComposerTrayRow tone="warn">Warning one</ComposerTrayRow>
        <ComposerTrayRow tone="warn">Warning two</ComposerTrayRow>
        <ComposerTrayRow tone="neutral">Permission applies from the next turn.</ComposerTrayRow>
        <ComposerTrayRow tone="warn" role="group" ariaLabel="Queued message">
          Failed queued message
        </ComposerTrayRow>
      </ComposerTray>,
    ),
  )

  expect(switcher()?.textContent).toContain('1/2')
  expect(warningArea()?.textContent).toContain('Warning one')
  expect(warningArea()?.textContent).not.toContain('Failed queued message')
  expect(host.querySelector('[role="group"][aria-label="Queued message"]')?.textContent).toContain(
    'Failed queued message',
  )
  expect(host.textContent).toContain('Permission applies from the next turn.')
})

test('minimised, the tray is one line: how many rows, the most urgent, and the round button pointing up', () => {
  const changes: boolean[] = []
  function Tray({ minimised }: { minimised: boolean }) {
    return (
      <ComposerTray
        minimise={{ minimised, onChange: (next) => changes.push(next) }}
        pinned={<div data-test-pinned="">Allow npm test?</div>}
      >
        <ComposerTrayRow role="group">Queued: also bump the version</ComposerTrayRow>
        <ComposerTrayRow tone="warn">The prompt cache goes cold in 4 min</ComposerTrayRow>
      </ComposerTray>
    )
  }
  act(() => root.render(<Tray minimised={false} />))
  const minimise = host.querySelector<HTMLButtonElement>('[data-tray-minimise]')
  expect(minimise?.getAttribute('aria-label')).toBe('Minimise to one line')
  expect(host.querySelector('[data-tray-minimised-line]')).toBeNull()
  act(() => minimise!.click())
  expect(changes).toEqual([true])

  act(() => root.render(<Tray minimised />))
  const line = host.querySelector<HTMLElement>('[data-tray-minimised-line]')
  expect(line?.textContent).toContain('2 things need you:')
  expect(line?.textContent).toContain('The prompt cache goes cold in 4 min')
  expect(line?.querySelector('[data-tray-tone="warn"]')).not.toBeNull()
  expect(host.querySelector<HTMLElement>('[data-tray-rows]')?.className).toContain('hidden')
  // What the agent waits on is never folded into the line.
  expect(host.querySelector('[data-test-pinned]')).not.toBeNull()
  act(() => line!.querySelector<HTMLButtonElement>('[data-minimise-button="up"]')!.click())
  expect(changes).toEqual([true, false])
})

test('a tray that cannot minimise draws no minimise button, and one with no rows draws no line', () => {
  act(() =>
    root.render(
      <ComposerTray>
        <ComposerTrayRow>Reading the chat…</ComposerTrayRow>
      </ComposerTray>,
    ),
  )
  expect(host.querySelector('[data-tray-minimise]')).toBeNull()
  act(() => root.render(<ComposerTray minimise={{ minimised: true, onChange: () => undefined }}>{null}</ComposerTray>))
  expect(host.querySelector('[data-tray-minimised-line]')).toBeNull()
})

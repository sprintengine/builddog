// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ApiBillingTrayRow, resetHiddenApiBillingNotices } from './apiBillingNotice'
import { ComposerTray } from './composerTray'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetHiddenApiBillingNotices()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const button = (label: string) =>
  Array.from(host.querySelectorAll('button')).find((each) => each.textContent?.trim() === label)

function renderRows(sources: (string | null)[], onDismiss = vi.fn()) {
  act(() =>
    root.render(
      <ComposerTray>
        {sources.map((source, index) => (
          <ApiBillingTrayRow key={index} source={source} onDismiss={onDismiss} />
        ))}
      </ComposerTray>,
    ),
  )
}

test('a subscription session shows no billing warning', () => {
  renderRows(['none'])
  expect(host.textContent).not.toContain('billing API usage')
})

test("don't show again hides the warning for that key source, in every chat and after a restart", () => {
  renderRows(['apiKeyHelper'])
  expect(host.textContent).toContain('remove apiKeyHelper from your Claude settings')

  act(() => button("Don't show again")!.click())
  expect(host.textContent).not.toContain('billing API usage')
  expect(JSON.parse(window.localStorage.getItem('sprintengine.apiBillingNotice.hiddenSources')!)).toEqual([
    'apiKeyHelper',
  ])

  // Another chat on the same source stays quiet, and so does a fresh mount.
  act(() => root.unmount())
  root = createRoot(host)
  renderRows(['apiKeyHelper'])
  expect(host.textContent).not.toContain('billing API usage')
})

test('a key from a different source still warns after one source was hidden', () => {
  renderRows(['apiKeyHelper'])
  act(() => button("Don't show again")!.click())
  renderRows(['ANTHROPIC_API_KEY'])
  expect(host.textContent).toContain('remove ANTHROPIC_API_KEY from your environment')
})

test('the close button dismisses only this time', () => {
  const onDismiss = vi.fn()
  renderRows(['apiKeyHelper'], onDismiss)
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click())
  expect(onDismiss).toHaveBeenCalledOnce()
  expect(window.localStorage.getItem('sprintengine.apiBillingNotice.hiddenSources')).toBeNull()
})

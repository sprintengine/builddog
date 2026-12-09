// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import SidebarAccountBar from './SidebarAccountBar'

// The rail's foot (owner ruling 2026-12-04, keeping the rail): top to bottom,
// the update glyph, Settings, and the account last. The bell is gone: what
// went wrong is in Settings ▸ Log. Usage and the add-extensions pill left the rail: Usage is the
// account menu's first row, and the Extensions glyph opens everything under it.
// The account button wears the app's logo, so the brand shows once.

function render(props: { collapsed: boolean }): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(
    <SidebarAccountBar
      accountOpen={false}
      setAccountOpen={() => {}}
      openSettings={() => {}}
      settingsOpen={false}
      settingsBadge={null}
      updateButton={<button aria-label="Check for updates" />}
      openUsage={() => {}}
      {...props}
    />,
  )
  return host
}

const labels = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label') ?? '')

test('on the rail: the update glyph, Settings, and the account last, with no bell', () => {
  expect(labels(render({ collapsed: true }))).toEqual(['Check for updates', 'Settings', 'Account · Your account'])
})

test('in a row, the account holds the left and the update glyph and the gear the right', () => {
  expect(labels(render({ collapsed: false }))).toEqual(['Account · Your account', 'Check for updates', 'Settings'])
})

test('Usage and the add-extensions pill are not on the rail', () => {
  const host = render({ collapsed: true })
  expect(labels(host)).not.toContain('Usage')
  expect(labels(host)).not.toContain('Extensions')
  expect(host.querySelector('.rail-extensions-pill')).toBeNull()
})

test('the account button is one square wearing the logo', () => {
  const host = render({ collapsed: true })
  const trigger = host.querySelector<HTMLElement>('[data-account-trigger]')
  expect(trigger?.querySelector('img'), 'the dog from the application icon').not.toBeNull()
  expect((trigger?.textContent ?? '').trim(), 'no name, arrow or caption beside it').toBe('')
  expect(trigger?.className).toContain('size-control-lg')
  expect(host.querySelectorAll('img'), 'the logo shows once').toHaveLength(1)
})

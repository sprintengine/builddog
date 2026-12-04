// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import type { SprintEngineAuthState } from '../../../../shared/electron-api'
import SidebarAccountBar from './SidebarAccountBar'

// The rail's foot (owner ruling 2026-12-04, keeping the rail): top to bottom,
// the bell until the log replaces it, the update glyph, Settings, and the
// account last. Usage and the add-extensions pill left the rail: Usage is the
// account menu's first row, and the Extensions glyph opens everything under it.
// Signed out, the account button wears the app's logo, so the brand shows once.

const SIGNED_OUT: SprintEngineAuthState = {
  authenticated: false,
  user: null,
  selectedOrganization: null,
  status: 'signed_out',
  message: null,
}

const SIGNED_IN: SprintEngineAuthState = {
  authenticated: true,
  user: { id: 'u1', email: 'dev@example.com', displayName: 'Dev Person', photoUrl: null },
  selectedOrganization: null,
  status: 'signed_in',
  message: null,
}

function render(props: { collapsed: boolean; authState?: SprintEngineAuthState }): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(
    <SidebarAccountBar
      authState={SIGNED_OUT}
      authMessage={null}
      accountOpen={false}
      setAccountOpen={() => {}}
      startLogin={() => {}}
      refreshAuthState={() => {}}
      logout={() => {}}
      openSettings={() => {}}
      settingsOpen={false}
      settingsBadge={null}
      bellSlot={<button aria-label="Notifications" />}
      updateButton={<button aria-label="Check for updates" />}
      openUsage={() => {}}
      {...props}
    />,
  )
  return host
}

const labels = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label') ?? '')

test('on the rail: the bell, the update glyph, Settings, and the account last', () => {
  expect(labels(render({ collapsed: true }))).toEqual([
    'Notifications',
    'Check for updates',
    'Settings',
    'Account · Your account',
  ])
})

test('in a row, the account holds the left and the update glyph and the gear the right', () => {
  expect(labels(render({ collapsed: false }))).toEqual([
    'Notifications',
    'Account · Your account',
    'Check for updates',
    'Settings',
  ])
})

test('Usage and the add-extensions pill are not on the rail', () => {
  const host = render({ collapsed: true })
  expect(labels(host)).not.toContain('Usage')
  expect(labels(host)).not.toContain('Extensions')
  expect(host.querySelector('.rail-extensions-pill')).toBeNull()
})

test('signed out, the account button is one square wearing the logo', () => {
  const host = render({ collapsed: true })
  const trigger = host.querySelector<HTMLElement>('[data-account-trigger]')
  expect(trigger?.getAttribute('data-account-face')).toBe('brand')
  expect(trigger?.querySelector('img'), 'the dog from the application icon').not.toBeNull()
  expect(trigger?.querySelector('[data-account-avatar]')).toBeNull()
  expect((trigger?.textContent ?? '').trim(), 'no name, arrow or caption beside it').toBe('')
  expect(trigger?.className).toContain('size-control-lg')
  expect(host.querySelectorAll('img'), 'the logo shows once').toHaveLength(1)
})

test('signed in, the same square wears the account’s initials, and no logo', () => {
  const host = render({ collapsed: true, authState: SIGNED_IN })
  const trigger = host.querySelector<HTMLElement>('[data-account-trigger]')
  expect(trigger?.getAttribute('data-account-face')).toBe('account')
  expect(trigger?.querySelector('[data-account-avatar]')?.textContent).toBe('DP')
  expect(host.querySelector('img')).toBeNull()
  expect(trigger?.className).toContain('size-control-lg')
})

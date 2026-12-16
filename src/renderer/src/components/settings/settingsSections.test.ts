import { expect, test } from 'vitest'

import { moduleSectionTabId, resolveInitialSettingsTab, settingsPagePart, settingsPageView } from './settingsSections'

// Old links into Settings: every section id that a page no longer has lands on
// the page that it folded into, and names the part of that page to show.

test('a section that folded into another page lands on that page, at its part', () => {
  expect(resolveInitialSettingsTab('settled-chats')).toBe('chats')
  expect(settingsPagePart('settled-chats')).toBe('settled-chats')
  expect(resolveInitialSettingsTab('trackers')).toBe('git')
  expect(settingsPagePart('trackers')).toBe('trackers')
  expect(resolveInitialSettingsTab('log')).toBe('advanced')
  expect(settingsPagePart('log')).toBe('log')
  // Version control is the head of Git and issues, so it needs no part.
  expect(resolveInitialSettingsTab('github')).toBe('git')
  expect(settingsPagePart('github')).toBeNull()
})

test('the sections that folded long ago still land where they did', () => {
  expect(resolveInitialSettingsTab('updates')).toBe('general')
  expect(resolveInitialSettingsTab('mobile')).toBe('remote')
  expect(resolveInitialSettingsTab('voice-dictation')).toBe('dictation')
  expect(resolveInitialSettingsTab(moduleSectionTabId('voice-dictation'))).toBe('dictation')
})

test('a page that still exists is its own page, with no part', () => {
  for (const id of ['general', 'chats', 'agents', 'browser', 'git', 'remote', 'advanced', 'module-section:weather']) {
    expect(resolveInitialSettingsTab(id)).toBe(id)
    expect(settingsPagePart(id)).toBeNull()
  }
  expect(resolveInitialSettingsTab(null)).toBeNull()
  expect(settingsPageView(undefined)).toBe('general')
  expect(settingsPageView('log')).toBe('advanced')
})

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { shouldShowFirstRunSetup, type FirstRunSetupInput } from './onboardingState'
import { normalizeAppSettings } from './slices/settingsSlice'

const FRESH: FirstRunSetupInput = {
  firstRunSetupDone: false,
  desktopPrimaryWindow: true,
  known: true,
  chatCount: 0,
  projectCount: 0,
}

test('a fresh profile in the desktop window is shown setup', () => {
  assert.equal(shouldShowFirstRunSetup(FRESH), true)
})

test('a profile that has been through setup is never shown it again', () => {
  assert.equal(shouldShowFirstRunSetup({ ...FRESH, firstRunSetupDone: true }), false)
})

test('a profile with a chat or a project is not shown setup', () => {
  assert.equal(shouldShowFirstRunSetup({ ...FRESH, chatCount: 1 }), false)
  assert.equal(shouldShowFirstRunSetup({ ...FRESH, projectCount: 1 }), false)
})

test('a window that cannot yet tell whether the profile is empty opens on the app', () => {
  assert.equal(shouldShowFirstRunSetup({ ...FRESH, known: false }), false)
})

test('a browser tab or a second window is not shown setup', () => {
  assert.equal(shouldShowFirstRunSetup({ ...FRESH, desktopPrimaryWindow: false }), false)
})

test('only a profile with no saved settings starts out not done', () => {
  assert.equal(normalizeAppSettings(undefined, []).firstRunSetupDone, false)
})

test('settings saved before setup existed mark it done, so an upgrade never sees it', () => {
  assert.equal(normalizeAppSettings({}, []).firstRunSetupDone, true)
  assert.equal(normalizeAppSettings({ conversationImportOffered: false }, []).firstRunSetupDone, true)
})

test('a saved answer is kept as it was saved', () => {
  assert.equal(normalizeAppSettings({ firstRunSetupDone: false }, []).firstRunSetupDone, false)
  assert.equal(normalizeAppSettings({ firstRunSetupDone: true }, []).firstRunSetupDone, true)
})

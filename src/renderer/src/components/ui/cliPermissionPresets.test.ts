import assert from 'node:assert/strict'

import { test } from 'vitest'

// The per-CLI permission preset: what every model of a CLI spawns on,
// remembered once for that CLI (owner ruling 2026-09-24). The picker's footer
// writes it and every spawn path resolves it, so the rules that matter here are
// the ones no surface can restate: the fallback, one value across a CLI's
// models, and the isolation between CLIs.

const store = await import('./cliPermissionPresets')
const { useWorkspaceStore } = await import('../../store/workspaceStore')

test('a CLI nobody has set resolves to the app-wide default', () => {
  store.__resetCliPermissionPresetsForTest()
  assert.equal(store.storedCliPermissionPreset('claude-code'), undefined)
  assert.equal(store.resolveCliPermissionPreset('claude-code', 'none'), 'none')
})

test('setting a CLI moves that CLI and no other', () => {
  store.__resetCliPermissionPresetsForTest()
  store.setCliPermissionPreset('claude-code', 'none')
  assert.equal(store.resolveCliPermissionPreset('claude-code', 'bypass'), 'none')
  assert.equal(store.resolveCliPermissionPreset('codex', 'bypass'), 'bypass', 'Codex keeps its own value')
  store.setCliPermissionPreset('codex', 'bypass')
  assert.equal(store.storedCliPermissionPreset('codex'), 'bypass')
  assert.equal(store.resolveCliPermissionPreset('claude-code', 'bypass'), 'none', 'and Codex cannot move Claude')
})

test('the map lives in the launch-settings read model that main fills', () => {
  store.__resetCliPermissionPresetsForTest()
  store.setCliPermissionPreset('codex', 'none')
  assert.deepEqual(useWorkspaceStore.getState().appSettings.cliPermissionPresets, { codex: 'none' })
  // Main's broadcast, from another window's pick, lands in the same place.
  useWorkspaceStore.setState((state) => ({
    appSettings: { ...state.appSettings, cliPermissionPresets: { codex: 'none', 'claude-code': 'bypass' } },
  }))
  assert.equal(store.storedCliPermissionPreset('claude-code'), 'bypass')
})

test('no CLI stores nothing and reads the fallback', () => {
  store.__resetCliPermissionPresetsForTest()
  store.setCliPermissionPreset(null, 'bypass')
  assert.equal(store.storedCliPermissionPreset(null), undefined)
  assert.equal(store.resolveCliPermissionPreset(null, 'none'), 'none')
  assert.deepEqual(useWorkspaceStore.getState().appSettings.cliPermissionPresets, {})
})

import assert from 'node:assert/strict'

import {
  classifyPersistedWorkspaceState,
  isDangerousEmptyClassification,
} from './persistenceSlice'
import { test } from 'vitest'

test('persistenceSlice', async () => {
  // classifyPersistedWorkspaceState ----------------------------------------------

  assert.equal(classifyPersistedWorkspaceState({ rawLocalStorage: null }), 'dangerous_empty_missing_storage')
  assert.equal(classifyPersistedWorkspaceState({ rawLocalStorage: 'not json {' }), 'dangerous_empty_unreadable')
  assert.equal(
    classifyPersistedWorkspaceState({
      rawLocalStorage: JSON.stringify({ state: 'not an object' }),
    }),
    'dangerous_empty_unreadable',
  )
  assert.equal(
    classifyPersistedWorkspaceState({
      rawLocalStorage: JSON.stringify({ state: { workspaces: [{ id: 'ws-1' }] } }),
    }),
    'present',
  )
  // Shape-only classifier: any empty workspaces envelope is dangerous regardless
  // of companion fields. Intent lives in markValidEmptyWorkspaceIntent, not in
  // the persisted state shape.
  assert.equal(
    classifyPersistedWorkspaceState({
      rawLocalStorage: JSON.stringify({ state: { workspaces: [] } }),
    }),
    'dangerous_empty_no_workspaces',
  )
  assert.equal(
    classifyPersistedWorkspaceState({
      rawLocalStorage: JSON.stringify({
        state: { workspaces: [], appSettings: {}, sidebarCollapsed: false, activeWorkspaceId: null },
      }),
    }),
    'dangerous_empty_no_workspaces',
    'companion fields must NOT promote an empty envelope to valid; intent is the only signal',
  )
  assert.equal(
    classifyPersistedWorkspaceState({
      rawLocalStorage: JSON.stringify({ state: { appSettings: {} } }),
    }),
    'dangerous_empty_no_workspaces',
  )

  // isDangerousEmptyClassification ----------------------------------------------

  assert.equal(isDangerousEmptyClassification('present'), false)
  assert.equal(isDangerousEmptyClassification('dangerous_empty_missing_storage'), true)
  assert.equal(isDangerousEmptyClassification('dangerous_empty_unreadable'), true)
  assert.equal(isDangerousEmptyClassification('dangerous_empty_no_workspaces'), true)

  // Intent is no longer a module-local flag — see workspaceRegistry.ts and the
  // workspaceRegistryEmptyState field on WorkspacesSliceState. The T22 helpers
  // (markValidEmptyWorkspaceIntent etc.) were removed in T23 when intent moved
  // onto the persisted state shape itself.

  console.log('persistenceSlice.test.ts: ok')
})

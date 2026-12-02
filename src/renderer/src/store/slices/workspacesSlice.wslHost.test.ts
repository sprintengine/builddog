import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { LayoutTemplate } from '../../../../shared/workspace'
import { useWorkspaceStore } from '../workspaceStore'

const template: LayoutTemplate = {
  id: 'solo-test',
  name: 'Solo',
  description: 'A one-tab chat',
  previewSlots: [],
  layout: {
    global: {},
    borders: [],
    layout: { type: 'row', children: [{ type: 'tabset', weight: 100, children: [] }] },
  },
}

test('a terminal chat whose terminals run in a WSL distribution is a record of this computer, keeping where they run', () => {
  const id = useWorkspaceStore.getState().addWorkspace(template, {
    name: 'Terminals',
    folderPath: 'C:\\code\\app',
    hostId: 'wsl:Ubuntu',
  })
  const record = useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === id)
  assert.ok(record, 'the record is made here')
  assert.equal(record.hostId, 'wsl:Ubuntu', 'where its terminals run')
  assert.equal('environment' in record, false, 'it names no other machine')
})

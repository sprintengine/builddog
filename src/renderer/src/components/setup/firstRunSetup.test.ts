import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import type { Workspace } from '../../../../shared/workspace'
import { launchSettingsClient } from '../../store/launchSettingsClient'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { leaveFirstRunSetup, openFirstRunSetup, useFirstRunSetup } from './firstRunSetup'

afterEach(() => {
  leaveFirstRunSetup()
  useWorkspaceStore.setState({ workspaces: [], chatViews: [] })
  vi.restoreAllMocks()
})

test('setup is a first run only when the profile has no chats, so running it again keeps the chat list', async () => {
  vi.spyOn(launchSettingsClient, 'update').mockResolvedValue(true)
  useWorkspaceStore.setState({ workspaces: [], chatViews: [] })
  await openFirstRunSetup()
  assert.equal(useFirstRunSetup.getState().firstRun, true)
  leaveFirstRunSetup()

  const chat = { id: 'chat-1', folderPath: '/Users/dev/app' } as Workspace
  useWorkspaceStore.setState({ workspaces: [chat] })
  await openFirstRunSetup()
  assert.equal(useFirstRunSetup.getState().firstRun, false)
})

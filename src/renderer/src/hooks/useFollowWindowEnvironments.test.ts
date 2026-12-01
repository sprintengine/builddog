// @vitest-environment jsdom
import { expect, test } from 'vitest'

import { seedViewOf } from '../utils/windowViews.test-helper'

const { windowEnvironmentTargets } = await import('./useFollowWindowEnvironments')

// The window follows the environments its views name, by route
// (`windowChatViews.ts`), not the records it keeps.

test("the window follows each route its views name, once, by its record's name else the route", () => {
  const sshCopy = { id: 'copy-1', environment: { kind: 'ssh' as const, id: 'build-box', label: 'dev@build-box' } }
  const sshCopy2 = { id: 'copy-2', environment: { kind: 'ssh' as const, id: 'build-box', label: 'dev@build-box' } }
  const attached = {
    id: 'attached-1',
    remoteOrigin: { connectionId: 'pair-1', machineName: 'mac-mini', workspaceId: 'far-1' },
  } as never
  const wslView = {
    ...seedViewOf({ id: 'gone-record' }),
    key: 'waiting:wsl:Ubuntu|w1',
    route: 'wsl:Ubuntu',
    chatId: 'w1',
  }
  const targets = windowEnvironmentTargets({
    workspaces: [sshCopy, sshCopy2, attached] as never,
    chatViews: [seedViewOf({ id: 'own-1' }), seedViewOf(sshCopy), seedViewOf(sshCopy2), seedViewOf(attached), wslView],
  })
  expect(targets).toEqual([
    { route: 'ssh:build-box', name: 'dev@build-box' },
    // A view whose record is gone still names its route; the route stands for its name.
    { route: 'wsl:Ubuntu', name: 'wsl:Ubuntu' },
  ])
})

test('a record with no view names nothing to follow', () => {
  const sshCopy = { id: 'copy-1', environment: { kind: 'ssh' as const, id: 'build-box', label: 'build-box' } }
  expect(windowEnvironmentTargets({ workspaces: [sshCopy] as never, chatViews: [] })).toEqual([])
})

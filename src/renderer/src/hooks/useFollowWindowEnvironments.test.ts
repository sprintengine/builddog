// @vitest-environment jsdom
import { expect, test } from 'vitest'

import { seedViewOf } from '../utils/windowViews.test-helper'

const { windowEnvironmentTargets } = await import('./useFollowWindowEnvironments')

// The window follows the environments its views name, by route
// (`windowChatViews.ts`), not the records it keeps.

test('the window follows each route its views name, once, never a paired one, named by the route', () => {
  const viewOn = (route: string, chatId: string) => ({
    ...seedViewOf({ id: chatId }),
    key: `waiting:${route}|${chatId}`,
    route,
    chatId,
  })
  const targets = windowEnvironmentTargets({
    workspaces: [],
    chatViews: [
      seedViewOf({ id: 'own-1' }),
      viewOn('ssh:build-box', 's1'),
      viewOn('ssh:build-box', 's2'),
      viewOn('tailnet:pair-1', 'far-1'),
      viewOn('wsl:Ubuntu', 'w1'),
    ],
  })
  expect(targets).toEqual([
    { route: 'ssh:build-box', name: 'ssh:build-box' },
    { route: 'wsl:Ubuntu', name: 'wsl:Ubuntu' },
  ])
})

test('a record with no view names nothing to follow', () => {
  expect(windowEnvironmentTargets({ workspaces: [{ id: 'own-1' }] as never, chatViews: [] })).toEqual([])
})

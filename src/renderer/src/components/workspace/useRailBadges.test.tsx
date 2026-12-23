// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import type { Workspace } from '../../../../shared/workspace'
import type { RailBadges } from './AppRail'
import { NO_CHATS_WANTING } from './sidebar/railChats'
import { useRailBadges } from './useRailBadges'

type Input = Parameters<typeof useRailBadges>[0]

/** The Home badge for these chats, as the rail draws it. */
function homeBadge(input: Partial<Input>): RailBadges['home'] {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let badges: RailBadges | null = null
  function Probe() {
    badges = useRailBadges({
      workspaces: [],
      activityByWorkspaceId: {},
      unseenDoneIds: new Set(),
      snoozedWorkspaceIds: new Set(),
      environmentChatsWanting: NO_CHATS_WANTING,
      onScreenWorkspaceId: null,
      activeGlobalSurface: null,
      ...input,
    })
    return null
  }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Probe />))
  act(() => root.unmount())
  return badges!.home
}

test("the Home badge adds the other machines' chats to this computer's", () => {
  const here = {
    workspaces: [{ id: 'w1' }, { id: 'w2' }] as Workspace[],
    activityByWorkspaceId: { w1: 'needs-input', w2: 'idle' } as Input['activityByWorkspaceId'],
    unseenDoneIds: new Set(['w2']),
  }
  const there = { needsInput: 1, failed: 1, finished: 1 }
  expect(homeBadge(here)?.count).toBe(2)
  expect(homeBadge({ ...here, environmentChatsWanting: there })?.count).toBe(5)
  expect(homeBadge({ environmentChatsWanting: there })?.count).toBe(3)
  expect(homeBadge({})).toEqual(homeBadge({ environmentChatsWanting: NO_CHATS_WANTING }))
})

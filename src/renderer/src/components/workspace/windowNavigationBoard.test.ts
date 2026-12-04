// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import {
  EMPTY_WORKSPACE_NAVIGATION_HISTORY,
  recordNavigationVisit,
  sameNavLocation,
  stepNavigationHistory,
} from '../../utils/workspaceNavigationHistory'
import {
  boardLocation,
  pushSubagentView,
  readSubagentViews,
  resetSubagentViews,
  restoreBoardLocation,
} from '../panels/agentChat/subagentViewStack'
import { windowNavLocation } from './windowNavigationHistory'

afterEach(() => resetSubagentViews())

const at = (workspaceView: string | null) =>
  windowNavLocation({
    surfaceId: null,
    surfaceView: null,
    newChatOpen: false,
    workspaceId: 'w1',
    workspaceView,
    sidebar: 'home',
  })!

test('a workflow board is a stop of its own, so Back from it returns to the chat', () => {
  const chat = at(null)
  pushSubagentView('w1', 'root', { kind: 'workflow', ownerAgentId: 'root', taskId: 'task_flow', label: 'build-items' })
  const board = at(boardLocation('w1'))
  expect(sameNavLocation(chat, board)).toBe(false)
  let history = recordNavigationVisit(EMPTY_WORKSPACE_NAVIGATION_HISTORY, chat)
  history = recordNavigationVisit(history, board)
  expect(history.entries).toHaveLength(2)

  const back = stepNavigationHistory(history, -1, () => true)
  expect(back?.entry).toEqual(chat)
  // What Back does with the entry it lands on: the chat, off the board.
  restoreBoardLocation('w1', back!.entry.kind === 'workspace' ? (back!.entry.view ?? null) : null)
  expect(readSubagentViews('w1', 'root')).toEqual([])

  const forward = stepNavigationHistory(back!.history, 1, () => true)
  restoreBoardLocation('w1', forward!.entry.kind === 'workspace' ? (forward!.entry.view ?? null) : null)
  expect(readSubagentViews('w1', 'root').map((view) => view.kind)).toEqual(['workflow'])
})

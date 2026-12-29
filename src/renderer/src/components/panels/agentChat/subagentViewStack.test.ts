import { afterEach, expect, test } from 'vitest'
import {
  boardLocation,
  placeSubagentViews,
  popSubagentView,
  popSubagentViewsTo,
  openSubagentView,
  readCoveringSubagentViews,
  readSubagentViews,
  resetSubagentViews,
  restoreBoardLocation,
  subagentViewOwner,
  uncoverChat,
  viewedChatOf,
  type SubagentView,
} from './subagentViewStack'

afterEach(() => resetSubagentViews())

const chat: SubagentView = { kind: 'chat', agentId: 'sub-1' }
const lane: SubagentView = { kind: 'lane', ownerAgentId: 'sub-1', laneId: 'toolu_1' }

test('going in stacks up, and Back pops one level at a time', () => {
  openSubagentView('w', 'root', chat)
  openSubagentView('w', 'root', lane)
  expect(readSubagentViews('w', 'root')).toEqual([chat, lane])
  popSubagentView('w', 'root')
  expect(readSubagentViews('w', 'root')).toEqual([chat])
  popSubagentView('w', 'root')
  expect(readSubagentViews('w', 'root')).toEqual([])
})

test('a stack belongs to its workspace and its chat', () => {
  openSubagentView('w', 'root', chat)
  expect(readSubagentViews('w', 'other')).toEqual([])
  expect(readSubagentViews('other', 'root')).toEqual([])
})

test('opening what is already on the stack goes back to it rather than stacking it twice', () => {
  openSubagentView('w', 'root', chat)
  openSubagentView('w', 'root', lane)
  openSubagentView('w', 'root', chat)
  expect(readSubagentViews('w', 'root')).toEqual([chat])
})

test('a crumb goes back to its depth, and depth nought is the chat itself', () => {
  openSubagentView('w', 'root', chat)
  openSubagentView('w', 'root', lane)
  popSubagentViewsTo('w', 'root', 1)
  expect(readSubagentViews('w', 'root')).toEqual([chat])
  popSubagentViewsTo('w', 'root', 0)
  expect(readSubagentViews('w', 'root')).toEqual([])
})

test('the chat in view is the top of the stack, and a lane’s is the chat holding it', () => {
  expect(viewedChatOf('w', 'root')).toBe('root')
  openSubagentView('w', 'root', chat)
  expect(viewedChatOf('w', 'root')).toBe('sub-1')
  openSubagentView('w', 'root', { kind: 'lane', ownerAgentId: 'root', laneId: 'toolu_2' })
  expect(viewedChatOf('w', 'root')).toBe('root')
  expect(subagentViewOwner(lane)).toBe('sub-1')
})

const board: SubagentView = { kind: 'workflow', ownerAgentId: 'root', taskId: 'task_flow', label: 'build-items' }
const boardLane: SubagentView = { kind: 'lane', ownerAgentId: 'root', laneId: 'workflow:task_flow:0', label: 'item-a' }

test('a board and what was opened from it are a location of their own, and putting it back restores them', () => {
  expect(boardLocation('w')).toBeNull()
  openSubagentView('w', 'root', board)
  const onBoard = boardLocation('w')
  expect(onBoard).not.toBeNull()
  openSubagentView('w', 'root', boardLane)
  const onAgent = boardLocation('w')
  expect(onAgent).not.toEqual(onBoard)

  // Back to the chat: off the board, the chat itself.
  restoreBoardLocation('w', null)
  expect(readSubagentViews('w', 'root')).toEqual([])
  // Forward again: on the agent opened from the board.
  restoreBoardLocation('w', onAgent)
  expect(readSubagentViews('w', 'root')).toEqual([board, boardLane])
  restoreBoardLocation('w', onBoard)
  expect(readSubagentViews('w', 'root')).toEqual([board])
  expect(subagentViewOwner(board)).toBe('root')
})

test('leaving a board keeps what stood under it, and a location that does not read is no board', () => {
  openSubagentView('w', 'root', chat)
  openSubagentView('w', 'root', board)
  restoreBoardLocation('w', 'not json')
  expect(readSubagentViews('w', 'root')).toEqual([chat])
})

const other: SubagentView = { kind: 'chat', agentId: 'sub-2' }

test('one opened from the chat takes the place of the one at its right, and one opened inside it goes on top', () => {
  openSubagentView('w', 'root', chat, 0)
  openSubagentView('w', 'root', lane, 1)
  expect(readSubagentViews('w', 'root')).toEqual([chat, lane])
  openSubagentView('w', 'root', other, 0)
  expect(readSubagentViews('w', 'root')).toEqual([other])
  // Pressed again, the one in view stays as it is.
  const views = readSubagentViews('w', 'root')
  openSubagentView('w', 'root', other, 0)
  expect(readSubagentViews('w', 'root')).toBe(views)
})

test('a subagent at the chat’s right hides nothing: the chat in the middle is still the tab’s own', () => {
  openSubagentView('w', 'root', chat)
  expect(readCoveringSubagentViews('w', 'root')).toEqual([chat])
  placeSubagentViews('w', 'root', 'beside')
  expect(readCoveringSubagentViews('w', 'root')).toEqual([])
  expect(viewedChatOf('w', 'root')).toBe('root')
  uncoverChat('w', 'root')
  expect(readSubagentViews('w', 'root')).toEqual([chat])
  // The same stack in a tab made narrower covers it, and uncovering takes it away.
  placeSubagentViews('w', 'root', 'over')
  uncoverChat('w', 'root')
  expect(readSubagentViews('w', 'root')).toEqual([])
})

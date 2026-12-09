import { test, expect } from 'vitest'
import {
  agentSurfaceCall,
  latestReplyTurnId,
  stepShownToUser,
  turnAgentLanes,
  turnFoldedSteps,
  turnFoldFailures,
} from '../src/turnFolds.js'
import type { TranscriptEntry, TranscriptToolEntry } from '../src/conversationProjection.js'
const tools: TranscriptToolEntry[] = ['one', 'two'].map((id) => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name: 'Read',
  status: 'done',
}))
const entry: Extract<TranscriptEntry, { kind: 'assistant' }> = {
  kind: 'assistant',
  turnId: 'turn',
  text: 'Answer',
  reasoning: '',
  status: 'complete',
  startedAt: 1000,
  completedAt: 81000,
}
test('the agents a turn spawned stay outside its runs of steps', () => {
  const lane: TranscriptToolEntry = { ...tools[0], id: 'lane', status: 'running', subagentLane: true }
  expect(turnAgentLanes([lane, ...tools])).toEqual([lane])
  // The steps are counted without it.
  expect(turnFoldedSteps([lane, ...tools])).toEqual(tools)
  expect(turnFoldedSteps([lane])).toEqual([])
  // A failed agent says so on its card, not on the fold.
  expect(turnFoldFailures([{ ...lane, status: 'done', outputStatus: 'error' }, ...tools])).toBe(0)
})

test('a late continuation turn does not take over as the latest reply', () => {
  const user = (id: string): TranscriptEntry => ({ kind: 'user', id, text: id })
  const reply = (turnId: string): TranscriptEntry => ({ ...entry, turnId })
  expect(latestReplyTurnId([user('a'), reply('a'), user('b'), reply('b')])).toBe('b')
  // A background agent's report after the turn ended arrives as its own turn.
  expect(latestReplyTurnId([user('a'), reply('a'), user('b'), reply('b'), reply('continuation')])).toBe('b')
  // A message still waiting for its reply leaves the previous one open.
  expect(latestReplyTurnId([user('a'), reply('a'), user('b')])).toBe('a')
  expect(latestReplyTurnId([reply('legacy')])).toBe('legacy')
  expect(latestReplyTurnId([])).toBeUndefined()
})

test('a turn counts the steps in its runs that went wrong', () => {
  expect(turnFoldFailures(tools)).toBe(0)
  const failed: TranscriptToolEntry[] = [
    { ...tools[0], toolKind: 'command', exitCode: 2 },
    { ...tools[1], outputStatus: 'error' },
  ]
  expect(turnFoldFailures(failed)).toBe(2)
})

test('what the agent made for the person to see is never folded', () => {
  const picture: TranscriptToolEntry = { ...tools[0], id: 'picture', name: 'GenerateImage' }
  expect(stepShownToUser(picture)).toBe(true)
  // A picture that failed to generate is one more step that went wrong.
  expect(stepShownToUser({ ...picture, outputStatus: 'error' })).toBe(false)
  expect(stepShownToUser(tools[0])).toBe(false)
  expect(turnFoldedSteps([...tools, picture])).toEqual(tools)
})

test('a plugin Studio offered stands outside the runs of steps, under any runtime’s name for the tool', () => {
  const offer = (name: string, serverName?: string): TranscriptToolEntry => ({
    ...tools[0],
    id: name,
    name,
    ...(serverName ? { serverName } : {}),
  })
  expect(stepShownToUser(offer('mcp__sprintengine-studio__plugin_offer'))).toBe(true)
  expect(stepShownToUser(offer('sprintengine-studio.plugin_offer'))).toBe(true)
  expect(stepShownToUser(offer('plugin_offer', 'sprintengine-studio'))).toBe(true)
  expect(stepShownToUser(offer('sprintengine-studio_plugin_offer'))).toBe(true)
  // Another server's tool of the same name is not ours to draw.
  expect(stepShownToUser(offer('mcp__other__plugin_offer'))).toBe(false)
  expect(stepShownToUser(offer('plugin_offer', 'other'))).toBe(false)
  // Nor is the search, or an offer the gateway refused.
  expect(stepShownToUser(offer('mcp__sprintengine-studio__plugin_search'))).toBe(false)
  expect(stepShownToUser({ ...offer('mcp__sprintengine-studio__plugin_offer'), outputStatus: 'error' })).toBe(false)
  const shown = offer('mcp__sprintengine-studio__plugin_offer')
  expect(turnFoldedSteps([shown, ...tools])).toEqual(tools)
})

test('files Studio showed stand outside the runs of steps, under any runtime’s name for the tool', () => {
  const view = (name: string, serverName?: string): TranscriptToolEntry => ({
    ...tools[0],
    id: name,
    name,
    ...(serverName ? { serverName } : {}),
  })
  expect(stepShownToUser(view('mcp__sprintengine-studio__file_view'))).toBe(true)
  expect(stepShownToUser(view('sprintengine-studio.file_view'))).toBe(true)
  expect(stepShownToUser(view('file_view', 'sprintengine-studio'))).toBe(true)
  expect(stepShownToUser(view('sprintengine-studio_file_view'))).toBe(true)
  expect(stepShownToUser(view('mcp__other__file_view'))).toBe(false)
  expect(stepShownToUser({ ...view('mcp__sprintengine-studio__file_view'), outputStatus: 'error' })).toBe(false)
})

test('a surface that the agent drew stands outside the runs of steps, and a change of one stays a step', () => {
  const call = (name: string, serverName?: string): TranscriptToolEntry => ({
    ...tools[0],
    id: name,
    name,
    input: { surfaceId: 's', components: [] },
    ...(serverName ? { serverName } : {}),
  })
  expect(agentSurfaceCall(call('mcp__sprintengine-studio__surface_show'))).toBe('show')
  expect(agentSurfaceCall(call('sprintengine-studio.surface_ask'))).toBe('ask')
  expect(agentSurfaceCall(call('surface_ask', 'sprintengine-studio'))).toBe('ask')
  // OpenCode joins the server and the tool with one underscore, and turns the tool's own dot into one too.
  expect(agentSurfaceCall(call('sprintengine-studio_surface_show'))).toBe('show')
  expect(agentSurfaceCall(call('mcp__other__surface_show'))).toBe(null)
  expect(stepShownToUser(call('mcp__sprintengine-studio__surface_show'))).toBe(true)
  expect(stepShownToUser(call('mcp__sprintengine-studio__surface_update'))).toBe(false)
  expect(stepShownToUser(call('mcp__sprintengine-studio__surface_check'))).toBe(false)
  expect(stepShownToUser({ ...call('mcp__sprintengine-studio__surface_ask'), outputStatus: 'error' })).toBe(false)
})

test('an ask that only waits again on a surface stays a step, so the surface is drawn once', () => {
  const ask = (input: TranscriptToolEntry['input'], inputTruncated?: boolean): TranscriptToolEntry => ({
    ...tools[0],
    name: 'mcp__sprintengine-studio__surface_ask',
    input,
    ...(inputTruncated ? { inputTruncated } : {}),
  })
  expect(agentSurfaceCall(ask({ surfaceId: 's' }))).toBe(null)
  expect(stepShownToUser(ask({ surfaceId: 's', waitSeconds: 60 }))).toBe(false)
  // A drawing call too large to keep has no components left in its input, and is still the surface.
  expect(agentSurfaceCall(ask({}, true))).toBe('ask')
})

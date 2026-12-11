import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  DOG_COMPACT_FLOOR_DEFAULT,
  DOG_COMPACT_FLOOR_MAX,
  DOG_COMPACT_FLOOR_MIN,
  applyDogSettingsPatch,
  dogApprovesUnasked,
  dogDefaultModel,
  dogFolderIn,
  dogInstruction,
  dogSwitchForTool,
  effectiveDogSettings,
  isDogFolder,
  normalizeDogSettings,
  normalizeDogSettingsPatch,
} from './dog'
import { PINNED_MODELS } from './cli-model-catalog'

// Dog's settings, the switches that his tool calls answer to, and his prompt.

test('his folder is the dog folder in the app folder of the home', () => {
  assert.equal(dogFolderIn('/Users/dev'), '/Users/dev/.builddog/dog')
  assert.equal(isDogFolder('/Users/dev/.builddog/dog'), true)
  assert.equal(isDogFolder('/Users/dev/.builddog/dog/'), true)
  assert.equal(isDogFolder('/Users/dev/projects/dog'), false)
})

test('nothing chosen reads as the defaults: start and message on, stop off, a 50k floor', () => {
  assert.deepEqual(effectiveDogSettings(undefined), {
    model: null,
    compactFloorTokens: DOG_COMPACT_FLOOR_DEFAULT,
    startAgents: true,
    messageChats: true,
    stopChats: false,
  })
})

test('the default model is pinned by id: Opus 5.5 with Claude Code installed, else GPT 6.2 Sol with Codex', () => {
  const opus = { cli: 'claude-code', model: PINNED_MODELS.opus55.model }
  const sol = { cli: 'codex', model: PINNED_MODELS.gpt62Sol.model }
  assert.deepEqual(dogDefaultModel({ 'claude-code': true, codex: true }), opus)
  assert.deepEqual(dogDefaultModel({ 'claude-code': false, codex: true }), sol)
  assert.deepEqual(dogDefaultModel({ codex: true }), sol)
  assert.deepEqual(dogDefaultModel({}), opus)
})

test('a patch keeps what is well formed, holds the floor to its range, and null returns a member to its default', () => {
  assert.equal(normalizeDogSettingsPatch({ model: { cli: '', model: 'x' }, stopChats: 'yes' }), null)
  assert.deepEqual(normalizeDogSettingsPatch({ model: { cli: 'cursor', model: '' } }), {
    model: { cli: 'cursor', model: '' },
  })
  assert.deepEqual(normalizeDogSettingsPatch({ compactFloorTokens: 5 }), { compactFloorTokens: DOG_COMPACT_FLOOR_MIN })
  assert.deepEqual(normalizeDogSettingsPatch({ compactFloorTokens: 9e9 }), {
    compactFloorTokens: DOG_COMPACT_FLOOR_MAX,
  })
  const stored = applyDogSettingsPatch(undefined, { stopChats: true, model: { cli: 'codex', model: 'm' } })
  assert.equal(effectiveDogSettings(stored).stopChats, true)
  const reset = applyDogSettingsPatch(stored, { stopChats: null })
  assert.equal(effectiveDogSettings(reset).stopChats, false)
  assert.deepEqual(reset.model, { cli: 'codex', model: 'm' })
  assert.equal(normalizeDogSettings('nonsense'), undefined)
})

test('each gated gateway tool answers to one switch', () => {
  assert.equal(dogSwitchForTool('agent.launch'), 'startAgents')
  assert.equal(dogSwitchForTool('conversation.create'), 'startAgents')
  assert.equal(dogSwitchForTool('conversation.send'), 'messageChats')
  assert.equal(dogSwitchForTool('conversation.interrupt'), 'stopChats')
  assert.equal(dogSwitchForTool('conversation.settle'), 'stopChats')
  assert.equal(dogSwitchForTool('workspace.list'), null)
})

test('a merge switch stored by an older build is dropped, and the rest of his settings are read', () => {
  assert.deepEqual(normalizeDogSettings({ mergePullRequests: true, stopChats: true }), {
    model: null,
    compactFloorTokens: null,
    startAgents: null,
    messageChats: null,
    stopChats: true,
  })
  assert.equal(normalizeDogSettings({ mergePullRequests: true }), undefined)
  assert.equal(normalizeDogSettingsPatch({ mergePullRequests: true }), null)
})

test('Start agents lets a launch run unasked, and never a command or a request that must ask', () => {
  const on = effectiveDogSettings(undefined)
  const launch = { action: 'mcp__sprintengine-studio__agent_launch', toolKind: 'mcp' as const, input: {} }
  const merge = { action: 'Bash', toolKind: 'command' as const, input: { command: 'gh pr merge 3 --merge' } }
  assert.equal(dogApprovesUnasked(launch, on), true)
  assert.equal(dogApprovesUnasked(merge, on), false)
  assert.equal(dogApprovesUnasked({ ...launch, mustAsk: true }, on), false)
  assert.equal(dogApprovesUnasked(launch, { ...on, startAgents: false }), false)
})

test('his prompt names what he may do, what he must ask about, and carries his notes', () => {
  const text = dogInstruction({
    notesPath: '/Users/dev/.builddog/dog/notes.md',
    notes: 'Likes short answers.',
    settings: effectiveDogSettings(undefined),
  })
  assert.match(text, /You may do these without asking:\n- start agents/u)
  assert.match(text, /Ask the person first[^]*stop other chats/u)
  assert.doesNotMatch(text, /gh pr merge/u)
  assert.match(text, /You do not merge pull requests yourself[^]*surface\.ask[^]*surface\.show/u)
  assert.match(text, /<notes>\nLikes short answers\.\n<\/notes>/u)
  assert.match(dogInstruction({ notesPath: 'n', notes: null, settings: effectiveDogSettings(undefined) }), /empty/u)
})

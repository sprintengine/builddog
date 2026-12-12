import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  DOG_COMPACT_FLOOR_DEFAULT,
  DOG_COMPACT_FLOOR_MAX,
  DOG_COMPACT_FLOOR_MIN,
  applyDogSettingsPatch,
  dogDefaultModel,
  dogFolderIn,
  dogInstruction,
  effectiveDogSettings,
  isDogChat,
  isDogFolder,
  normalizeDogSettings,
  normalizeDogSettingsPatch,
} from './dog'
import { PINNED_MODELS } from './cli-model-catalog'

// Dog's settings and his prompt.

test('his folder is the dog folder in the app folder of the home', () => {
  assert.equal(dogFolderIn('/Users/dev'), '/Users/dev/.builddog/dog')
  assert.equal(isDogFolder('/Users/dev/.builddog/dog'), true)
  assert.equal(isDogFolder('/Users/dev/.builddog/dog/'), true)
  assert.equal(isDogFolder('/Users/dev/projects/dog'), false)
})

test('his chat is known by the mark on its agent, never by the folder it runs in', () => {
  assert.equal(isDogChat({ agents: { a: { dog: true }, helper: {} } }), true)
  // A chat that lost his mark, or any chat that stands in his folder, is an ordinary chat.
  assert.equal(isDogChat({ agents: { a: {} } }), false)
  assert.equal(isDogChat({ agents: {} }), false)
  assert.equal(isDogChat({}), false)
})

test('nothing chosen reads as the defaults: off, no model and a 50k floor', () => {
  assert.deepEqual(effectiveDogSettings(undefined), {
    enabled: false,
    model: null,
    compactFloorTokens: DOG_COMPACT_FLOOR_DEFAULT,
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
  assert.equal(normalizeDogSettingsPatch({ model: { cli: '', model: 'x' }, enabled: 'yes' }), null)
  assert.deepEqual(normalizeDogSettingsPatch({ model: { cli: 'cursor', model: '' } }), {
    model: { cli: 'cursor', model: '' },
  })
  assert.deepEqual(normalizeDogSettingsPatch({ compactFloorTokens: 5 }), { compactFloorTokens: DOG_COMPACT_FLOOR_MIN })
  assert.deepEqual(normalizeDogSettingsPatch({ compactFloorTokens: 9e9 }), {
    compactFloorTokens: DOG_COMPACT_FLOOR_MAX,
  })
  const stored = applyDogSettingsPatch(undefined, { enabled: true, model: { cli: 'codex', model: 'm' } })
  assert.equal(effectiveDogSettings(stored).enabled, true)
  const reset = applyDogSettingsPatch(stored, { enabled: null })
  assert.equal(effectiveDogSettings(reset).enabled, false)
  assert.deepEqual(reset.model, { cli: 'codex', model: 'm' })
  assert.equal(normalizeDogSettings('nonsense'), undefined)
})

test('the switches that an older version stored are dropped when his settings are read or patched', () => {
  const old = { model: { cli: 'codex', model: 'm' }, compactFloorTokens: null, stopChats: true, startAgents: false }
  assert.deepEqual(normalizeDogSettings(old), {
    enabled: null,
    model: { cli: 'codex', model: 'm' },
    compactFloorTokens: null,
  })
  assert.deepEqual(applyDogSettingsPatch(old as never, { enabled: true }), {
    enabled: true,
    model: { cli: 'codex', model: 'm' },
    compactFloorTokens: null,
  })
})

test('his prompt says that he has full permissions, and carries his notes', () => {
  const text = dogInstruction({ notesPath: '/Users/dev/.builddog/dog/notes.md', notes: 'Likes short answers.' })
  assert.match(text, /You have full permissions/u)
  assert.doesNotMatch(text, /Ask the person first/u)
  assert.match(text, /<notes>\nLikes short answers\.\n<\/notes>/u)
  assert.match(dogInstruction({ notesPath: 'n', notes: null }), /empty/u)
})

import { expect, test } from 'vitest'

import { mergeCliModelCatalog } from './cli-model-catalog'
import { discoveredModelTraits, fitEffort, modelEfforts, pickedModelTraits } from './chat-model-traits'

const catalogs = {
  'claude-code': {
    models: [{ id: 'default' }, { id: 'claude-opus-5-5', supportsFastMode: true }, { id: 'claude-sonnet-5-6' }],
    fetchedAt: '2026-12-23T00:00:00.000Z',
    source: 'agent-sdk' as const,
  },
}

test('a chat model has only what its own CLI lists for it', () => {
  expect(discoveredModelTraits(catalogs, 'claude-agent', 'claude-opus-5-5')).toEqual({ fastMode: true })
  expect(discoveredModelTraits(catalogs, 'claude-agent', 'claude-sonnet-5-6')).toEqual({})
  expect(discoveredModelTraits(catalogs, 'claude-agent', 'never-listed')).toBeNull()
  expect(discoveredModelTraits(catalogs, 'codex-agent', 'claude-opus-5-5')).toBeNull()
})

test('no model picked reads the row of the CLI’s own default, or what the list says of it', () => {
  const rows = [{ id: 'default', fastMode: true as const }, { id: 'plain' }]
  expect(pickedModelTraits(rows, null)).toEqual(rows[0])
  expect(pickedModelTraits([{ id: 'plain' }], undefined, { fastMode: true })).toEqual({ fastMode: true })
  // A typed id that nothing lists never borrows the default's.
  expect(pickedModelTraits(rows, 'typed-by-hand', { fastMode: true })).toEqual({})
})

test('a chat runs the levels that its model lists, and its provider’s own where the model lists none', () => {
  const provider = ['low', 'medium', 'high', 'xhigh']
  expect(modelEfforts(provider, ['low', 'high', 'ultra'])).toEqual(['low', 'high', 'ultra'])
  expect(modelEfforts(provider, undefined)).toEqual(provider)
  expect(modelEfforts(null, ['low', 'high'])).toEqual([])
})

test('an effort that a model lacks falls back to the nearest cheaper one that it has', () => {
  const levels = ['low', 'medium', 'high', 'xhigh', 'max']
  expect(fitEffort('max', levels)).toBe('max')
  expect(fitEffort('persistent', levels)).toBe('max')
  expect(fitEffort('ultra', ['low', 'medium'])).toBe('medium')
  expect(fitEffort('minimal', levels)).toBe('low')
  expect(fitEffort('ultra', [])).toBeUndefined()
  expect(fitEffort('unheard-of', levels)).toBeUndefined()
  expect(fitEffort(undefined, levels)).toBeUndefined()
})

test('a model that the person hid runs without what no picker shows for it', () => {
  const opus = { id: 'claude-opus-5-5', supportsFastMode: true, effortLevels: ['low', 'max'] }
  const discovered = { ...catalogs['claude-code'], models: [opus] }
  const picker = mergeCliModelCatalog({ allowCustomId: true } as never, [], discovered, 0, [opus.id])
  expect(pickedModelTraits(picker?.options, opus.id)).toEqual({})
  expect(discoveredModelTraits({ 'claude-code': discovered }, 'claude-agent', opus.id, [opus.id])).toBeNull()
  expect(discoveredModelTraits({ 'claude-code': discovered }, 'claude-agent', opus.id, [])).not.toBeNull()
})

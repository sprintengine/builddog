import { expect, test } from 'vitest'

import {
  applySpeechSettingsPatch,
  effectiveSpeechSettings,
  normalizeSpeechDictionary,
  normalizeSpeechSettings,
  normalizeSpeechSettingsPatch,
} from './settings'
import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  normalizeAgentLaunchSettings,
  normalizeAgentLaunchSettingsPatch,
} from '../launch-settings'

// The person's choices for dictation, stored with the launch settings: the
// provider, whether to polish, the language, and the dictionary.

test('nothing chosen means no provider, no polish, any language and no dictionary', () => {
  expect(normalizeSpeechSettings(undefined)).toBeUndefined()
  expect(effectiveSpeechSettings(undefined)).toEqual({ provider: null, polish: false, language: null, dictionary: [] })
})

test('a patch keeps only the members of the right shape', () => {
  expect(normalizeSpeechSettingsPatch({ provider: 'acme.speech/main', polish: true, language: 'de' })).toEqual({
    provider: 'acme.speech/main',
    polish: true,
    language: 'de',
  })
  expect(normalizeSpeechSettingsPatch({ provider: 'no slash', polish: 'yes', language: 'German' })).toBeNull()
  expect(normalizeSpeechSettingsPatch({ provider: null, dictionary: null })).toEqual({ provider: null, dictionary: [] })
})

test('a dictionary is trimmed, held to one entry for each term, and has no misspelling that is the term', () => {
  expect(
    normalizeSpeechDictionary([
      { term: '  BuildDog ', misspellings: ['build dog', 'BUILDDOG', 'build  dog', 3] },
      { term: 'BuildDog', misspellings: ['bill dog'] },
      { term: '', misspellings: ['x'] },
      'gRPC',
      { term: 'gRPC' },
    ]),
  ).toEqual([
    { term: 'BuildDog', misspellings: ['build dog'] },
    { term: 'gRPC', misspellings: [] },
  ])
})

test('a patch replaces only the members that it names', () => {
  const held = applySpeechSettingsPatch(undefined, { provider: 'acme.speech/main' })
  expect(held).toEqual({ provider: 'acme.speech/main', polish: null, language: null, dictionary: [] })
  expect(applySpeechSettingsPatch(held, { polish: true })).toEqual({ ...held, polish: true })
  expect(applySpeechSettingsPatch(held, { provider: null }).provider).toBeNull()
})

test('the choices ride in the launch settings, through a patch and back from the stored file', () => {
  const patch = normalizeAgentLaunchSettingsPatch({
    speech: { provider: 'acme.speech/main', dictionary: [{ term: 'BuildDog', misspellings: ['build dog'] }] },
  })
  const next = applyAgentLaunchSettingsPatch(emptyAgentLaunchSettings(), patch)
  expect(next.speech).toEqual({
    provider: 'acme.speech/main',
    polish: null,
    language: null,
    dictionary: [{ term: 'BuildDog', misspellings: ['build dog'] }],
  })
  expect(normalizeAgentLaunchSettings(JSON.parse(JSON.stringify(next))).speech).toEqual(next.speech)
  expect(normalizeAgentLaunchSettings({}).speech).toBeUndefined()
})

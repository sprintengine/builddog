// A speech provider's two worker methods: what BuildDog hands them, which the
// parsers hold to its shape, and the registrations that answer a handler's
// result or its thrown error as a refusal with its words.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  SPEECH_PROVIDER_FAILED,
  isSpeechLanguage,
  parseSpeechPolishParams,
  parseSpeechTranscribeParams,
  speechPolishResultProblem,
  speechProviderMethods,
  speechTranscribeResultProblem,
} from '../src/index'

const audio = {
  path: '/tmp/recording.wav',
  format: 'wav',
  sampleRate: 16_000,
  channels: 1,
  bitsPerSample: 16,
  durationMs: 1500,
}

test('transcribe is handed a 16 kHz mono 16-bit WAV file, and maybe a language and vocabulary', () => {
  assert.deepEqual(parseSpeechTranscribeParams({ audio, language: 'pt-BR', vocabulary: ['BuildDog'] }), {
    ok: true,
    params: { audio, language: 'pt-BR', vocabulary: ['BuildDog'] },
  })
  assert.deepEqual(parseSpeechTranscribeParams({ audio, extra: true }), { ok: true, params: { audio } })
  for (const bad of [
    undefined,
    {},
    { audio: { ...audio, path: '' } },
    { audio: { ...audio, sampleRate: 44_100 } },
    { audio: { ...audio, format: 'mp3' } },
    { audio: { ...audio, durationMs: -1 } },
    { audio, language: 'English' },
    { audio, vocabulary: 'BuildDog' },
    { audio, vocabulary: ['x'.repeat(101)] },
  ])
    assert.equal(parseSpeechTranscribeParams(bad).ok, false, JSON.stringify(bad))
})

test('polish is handed the text, and maybe the draft around it and the vocabulary', () => {
  assert.deepEqual(parseSpeechPolishParams({ text: 'it works', before: 'So', vocabulary: [] }), {
    ok: true,
    params: { text: 'it works', before: 'So', vocabulary: [] },
  })
  assert.equal(parseSpeechPolishParams({}).ok, false)
  assert.equal(parseSpeechPolishParams({ text: 'x', after: 'y'.repeat(1001) }).ok, false)
})

test('a language is a BCP 47 tag', () => {
  for (const tag of ['en', 'pt-BR', 'zh-Hant-TW', 'yue']) assert.equal(isSpeechLanguage(tag), true, tag)
  for (const tag of ['', 'e', 'english', 'en_GB', 3]) assert.equal(isSpeechLanguage(tag), false, String(tag))
})

test('an answer is an object with text, and cleaned is true or false', () => {
  assert.equal(speechTranscribeResultProblem({ text: 'hi' }), null)
  assert.equal(speechTranscribeResultProblem({ text: 'hi', cleaned: true }), null)
  assert.notEqual(speechTranscribeResultProblem({ text: 'hi', cleaned: 'yes' }), null)
  assert.notEqual(speechTranscribeResultProblem('hi'), null)
  assert.equal(speechPolishResultProblem({ text: 'hi' }), null)
  assert.notEqual(speechPolishResultProblem({ words: 'hi' }), null)
})

test("the registrations answer a handler's result, and its thrown error as a refusal", async () => {
  const methods = speechProviderMethods({
    transcribe: async ({ audio: { durationMs } }) => {
      if (durationMs > 1000) throw new Error('The speech server could not be reached.')
      return { text: 'short' }
    },
    polish: ({ text }) => ({ text: `${text}.` }),
  })
  assert.deepEqual(Object.keys(methods), ['transcribe', 'polish'])
  assert.equal(methods.transcribe!.access, 'read')
  const context = {} as never
  assert.deepEqual(await methods.transcribe!.handler({ audio: { ...audio, durationMs: 10 } }, context), {
    ok: true,
    result: { text: 'short' },
  })
  assert.deepEqual(await methods.transcribe!.handler({ audio }, context), {
    ok: false,
    code: SPEECH_PROVIDER_FAILED,
    message: 'The speech server could not be reached.',
  })
  assert.deepEqual(await methods.polish!.handler({ text: 'done' }, context), { ok: true, result: { text: 'done.' } })

  const named = speechProviderMethods({ transcribe: () => ({ text: '' }) }, { transcribe: 'speech.text' })
  assert.deepEqual(Object.keys(named), ['speech.text'])
})

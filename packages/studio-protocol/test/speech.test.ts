import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_CAPABILITIES } from '../src/handshake'
import { STUDIO_METHODS, STUDIO_TOPICS, parseStudioMethodParams } from '../src/methods'
import { STUDIO_SPEECH_AUDIO } from '../src/speech'

// Dictation's methods: the status for a client that reads the chats, a
// transcription for one that drives them, and a push when either changes.
// All of them sit behind the `speech` capability, so a client asks only a
// Studio that advertised it.

test('dictation is behind its capability, read by readers and done by operators', () => {
  assert.ok(STUDIO_CAPABILITIES.includes('speech'))
  assert.equal(STUDIO_METHODS['speech.status'].scope, 'conversation:read')
  assert.equal(STUDIO_METHODS['speech.status'].capability, 'speech')
  assert.equal(STUDIO_METHODS['speech.transcribe'].scope, 'conversation:operate')
  assert.equal(STUDIO_METHODS['speech.transcribe'].mutation, true)
  assert.equal(STUDIO_TOPICS['speech.changed'].capability, 'speech')
})

test('a transcription names its command, the staged recording, and maybe a language and the draft around it', () => {
  const parsed = parseStudioMethodParams('speech.transcribe', {
    commandId: 'dictate-1',
    uploadId: 'u-1',
    language: 'en-GB',
    context: { before: 'Fix the', after: '' },
  })
  assert.deepEqual(parsed, {
    ok: true,
    params: { commandId: 'dictate-1', uploadId: 'u-1', language: 'en-GB', context: { before: 'Fix the', after: '' } },
  })
  for (const bad of [
    { uploadId: 'u-1' },
    { commandId: 'c' },
    { commandId: 'c', uploadId: 'u-1', language: 'English' },
    { commandId: 'c', uploadId: 'u-1', context: 'before' },
    { commandId: 'c', uploadId: 'u-1', context: { before: 'x'.repeat(1001) } },
  ])
    assert.equal(parseStudioMethodParams('speech.transcribe', bad).ok, false, JSON.stringify(bad))
})

test('a recording is staged as audio/wav, and may run past ten minutes', () => {
  assert.equal(STUDIO_SPEECH_AUDIO.mediaType, 'audio/wav')
  const bytesPerMinute = STUDIO_SPEECH_AUDIO.sampleRate * (STUDIO_SPEECH_AUDIO.bitsPerSample / 8) * 60
  assert.ok(STUDIO_SPEECH_AUDIO.maxBytes > bytesPerMinute * 10)
  const begun = parseStudioMethodParams('uploads.begin', {
    mediaType: 'audio/wav',
    byteLength: 1000,
    purpose: 'audio',
  })
  assert.equal(begun.ok, true)
  assert.equal(
    parseStudioMethodParams('uploads.begin', { mediaType: 'audio/webm', byteLength: 1000, purpose: 'audio' }).ok,
    false,
  )
})

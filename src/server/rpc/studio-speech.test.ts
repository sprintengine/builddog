import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { STUDIO_SCOPES, STUDIO_SPEECH_AUDIO, type StudioGrant } from '../../../packages/studio-protocol/src/public'
import { pcm16ToWav } from '../../shared/speech/wav'
import { createSpeechService, type SpeechCallOutcome, type SpeechProviderEntry } from '../speech/speech-service'
import { createStudioRpcRouter } from './studio-rpc-router'
import { createFakeBackend } from './studio-rpc.test-helper'
import { createStudioUploads } from './studio-uploads'

// Dictation over the connection: a client stages its recording with
// `uploads.*` as `purpose: 'audio'` and spends it with `speech.transcribe`.
// The status is for any client that reads the chats, and a transcription for
// one that drives them, so a phone that was paired to operate conversations
// may dictate, and an embed that only reads may not. A command id is
// answered once, so a client that asks again after a dropped connection gets
// the same text without the provider hearing the recording twice.

const disposers: Array<() => unknown> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

const provider: SpeechProviderEntry = {
  key: 'acme.speech/main',
  name: 'Speech server',
  extensionId: 'acme.speech',
  extensionName: 'Acme speech',
  polish: false,
  transcribeMethod: 'transcribe',
}

function setup(
  options: { providers?: SpeechProviderEntry[]; answer?: () => SpeechCallOutcome; served?: boolean } = {},
) {
  const heard: Array<{ clientId: string; params: unknown }> = []
  const uploads = createStudioUploads()
  disposers.push(() => uploads.close())
  const speech = createSpeechService({
    source: {
      list: () => options.providers ?? [provider],
      call: async ({ clientId, params }) => {
        heard.push({ clientId, params })
        return options.answer ? options.answer() : { ok: true, result: { text: 'um, ship it' } }
      },
    },
    settings: () => undefined,
  })
  const router = createStudioRpcRouter({
    backend: createFakeBackend(),
    info: () => ({}) as never,
    uploads,
    modules: { speech: () => (options.served === false ? null : speech) } as never,
  })
  disposers.push(() => router.close())
  const context = { connectionId: 'c1', slot: 1, ownWindow: false }
  const grant = (clientId: string, owner: boolean, scopes: StudioGrant['scopes']): StudioGrant => ({
    clientId,
    name: clientId,
    owner,
    scopes,
    ceiling: 'bypass',
  })
  const handle = (asking: StudioGrant, method: string, params: unknown) =>
    router.handle(asking, method as never, params as never, context) as Promise<{
      ok: boolean
      result?: any
      error?: { code: string; message: string }
    }>
  return {
    heard,
    handle,
    owner: grant('owner', true, [...STUDIO_SCOPES]),
    phone: grant('phone', false, ['conversation:read', 'conversation:operate']),
    embed: grant('embed', false, ['conversation:read']),
  }
}

const code = (answer: { ok: boolean; error?: { code: string } }) => (answer.ok ? 'ok' : answer.error!.code)

// Half a second of silence, as a client records it.
const recording = Buffer.from(pcm16ToWav(new Int16Array(8_000)))

async function stage(handle: ReturnType<typeof setup>['handle'], asking: StudioGrant, bytes = recording) {
  const begun = await handle(asking, 'uploads.begin', {
    mediaType: STUDIO_SPEECH_AUDIO.mediaType,
    byteLength: bytes.length,
    purpose: 'audio',
  })
  assert.equal(code(begun), 'ok', JSON.stringify(begun))
  const uploadId = begun.result.uploadId as string
  const appended = await handle(asking, 'uploads.append', { uploadId, offset: 0, dataBase64: bytes.toString('base64') })
  assert.equal(code(appended), 'ok', JSON.stringify(appended))
  return uploadId
}

test('a paired phone that operates conversations reads the status and dictates; the text is cleaned', async () => {
  const { handle, phone, heard } = setup()
  const status = await handle(phone, 'speech.status', {})
  assert.equal(code(status), 'ok')
  assert.equal(status.result.selected, 'acme.speech/main')
  assert.deepEqual(
    status.result.providers.map((entry: { key: string }) => entry.key),
    ['acme.speech/main'],
  )

  const uploadId = await stage(handle, phone)
  const answer = await handle(phone, 'speech.transcribe', { commandId: 'dictate-1', uploadId, language: 'en' })
  assert.equal(code(answer), 'ok', JSON.stringify(answer))
  assert.deepEqual(answer.result, {
    text: 'ship it',
    raw: 'um, ship it',
    polished: false,
    provider: 'acme.speech/main',
  })
  assert.equal(heard.length, 1)
  assert.equal(heard[0]?.clientId, 'phone')
})

test('a client that only reads the chats may see the status but not dictate', async () => {
  const { handle, embed, owner, heard } = setup()
  assert.equal(code(await handle(embed, 'speech.status', {})), 'ok')
  const uploadId = await stage(handle, owner)
  assert.equal(code(await handle(embed, 'speech.transcribe', { commandId: 'd', uploadId })), 'scope_required')
  assert.equal(heard.length, 0)
})

test('a command id that is asked again is answered from the first answer', async () => {
  const { handle, owner, heard } = setup()
  const uploadId = await stage(handle, owner)
  const first = await handle(owner, 'speech.transcribe', { commandId: 'dictate-1', uploadId })
  const again = await handle(owner, 'speech.transcribe', { commandId: 'dictate-1', uploadId })
  assert.equal(code(first), 'ok')
  assert.deepEqual(again, first)
  assert.equal(heard.length, 1)
  // The recording that came to text is not heard a second time under another command id.
  const another = await handle(owner, 'speech.transcribe', { commandId: 'dictate-2', uploadId })
  assert.equal(code(another), 'invalid_params')
  assert.match(another.error!.message, /already turned into text/u)
  assert.equal(heard.length, 1)
})

test("a recording is another client's to spend only if it staged it", async () => {
  const { handle, owner, phone } = setup()
  const uploadId = await stage(handle, owner)
  assert.equal(code(await handle(phone, 'speech.transcribe', { commandId: 'd', uploadId })), 'not_found')
})

test('a recording that did not come to text may be tried again under a new command id', async () => {
  let failing = true
  const { handle, owner, heard } = setup({
    answer: () =>
      failing ? { ok: false, message: 'The speech server is busy.' } : { ok: true, result: { text: 'done' } },
  })
  const uploadId = await stage(handle, owner)
  const failed = await handle(owner, 'speech.transcribe', { commandId: 'd1', uploadId })
  assert.equal(code(failed), 'speech_failed')
  assert.match(failed.error!.message, /busy/u)
  failing = false
  const retried = await handle(owner, 'speech.transcribe', { commandId: 'd2', uploadId })
  assert.equal(code(retried), 'ok')
  assert.equal(retried.result.text, 'done')
  assert.equal(heard.length, 2)
})

test('with no provider, dictation is refused with a typed error, and the recording is kept', async () => {
  const { handle, owner } = setup({ providers: [] })
  const status = await handle(owner, 'speech.status', {})
  assert.deepEqual(status.result.providers, [])
  const uploadId = await stage(handle, owner)
  const refused = await handle(owner, 'speech.transcribe', { commandId: 'd', uploadId })
  assert.equal(code(refused), 'speech_unavailable')
  assert.ok(refused.error!.message.length > 0)
})

test('a recording is WAV, not too long, and staged as audio', async () => {
  const { handle, owner } = setup()
  const tooLong = await handle(owner, 'uploads.begin', {
    mediaType: STUDIO_SPEECH_AUDIO.mediaType,
    byteLength: STUDIO_SPEECH_AUDIO.maxBytes + 1,
    purpose: 'audio',
  })
  assert.equal(code(tooLong), 'too_large')
  const notWav = await handle(owner, 'uploads.begin', { mediaType: 'audio/mpeg', byteLength: 1000, purpose: 'audio' })
  assert.equal(code(notWav), 'invalid_params')

  // A picture's upload is not a recording.
  const picture = Buffer.from('not really a picture, but staged as one')
  const begun = await handle(owner, 'uploads.begin', {
    mediaType: 'image/png',
    byteLength: picture.length,
    purpose: 'picture',
  })
  const uploadId = begun.result.uploadId as string
  await handle(owner, 'uploads.append', { uploadId, offset: 0, dataBase64: picture.toString('base64') })
  const notRecording = await handle(owner, 'speech.transcribe', { commandId: 'd', uploadId })
  assert.equal(code(notRecording), 'invalid_params')
  assert.match(notRecording.error!.message, /not a recording/u)

  // Bytes that were staged as audio but are not a recording are refused.
  const junk = await stage(handle, owner, Buffer.alloc(100, 7))
  assert.equal(code(await handle(owner, 'speech.transcribe', { commandId: 'j', uploadId: junk })), 'invalid_params')
})

test('a Studio that does not serve dictation answers unavailable', async () => {
  const { handle, owner } = setup({ served: false })
  assert.equal(code(await handle(owner, 'speech.status', {})), 'unavailable')
  assert.equal(code(await handle(owner, 'speech.transcribe', { commandId: 'd', uploadId: 'u' })), 'unavailable')
})

// Your tests, in TypeScript: `npm test` runs test/*.test.ts with `node --test`,
// loading the source as Studio loads it (see AGENTS.md). Drive the source with
// the SDK's fakes, handing them `manifest` from ./manifest.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { createFakeMainHost } from '@builddog/extension-sdk/testing'

import { activate } from '../extension/src/main'
import { manifest } from './manifest'

// A recording as BuildDog hands it over: a WAV file in a folder of its own.
const folder = mkdtempSync(join(tmpdir(), 'speech-provider-test-'))
const path = join(folder, 'recording.wav')
writeFileSync(path, Buffer.from('RIFF....WAVE'))
const audio = { path, format: 'wav', sampleRate: 16_000, channels: 1, bitsPerSample: 16, durationMs: 1000 }

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
process.on('exit', () => rmSync(folder, { recursive: true, force: true }))

test('a recording is sent to the speech server, and its text is the answer', async () => {
  const sent: Array<{ url: string; type: string | null; bytes: number }> = []
  globalThis.fetch = async (input, init) => {
    sent.push({
      url: String(input),
      type: new Headers(init?.headers).get('content-type'),
      bytes: (init?.body as Uint8Array).byteLength,
    })
    return Response.json({ text: 'hello there' })
  }
  const fake = createFakeMainHost({ manifest, appState: { endpoint: 'https://speech.example.com/transcribe' } })
  activate(fake.host)
  const answer = await fake.methods.read('transcribe' as never, { audio, language: 'en' } as never)
  assert.deepEqual(answer, { ok: true, result: { text: 'hello there' } })
  assert.deepEqual(sent, [{ url: 'https://speech.example.com/transcribe?language=en', type: 'audio/wav', bytes: 12 }])
  assert.deepEqual(fake.undeclared, [], 'everything it used is declared in extension/extension.json')
})

test('without an address, or when the server fails, the person is told why', async () => {
  const unset = createFakeMainHost({ manifest })
  activate(unset.host)
  const refused = (await unset.methods.read('transcribe' as never, { audio } as never)) as { ok: boolean; message?: string }
  assert.equal(refused.ok, false)
  assert.match(refused.message ?? '', /Set the address/)

  globalThis.fetch = async () => new Response('busy', { status: 503, statusText: 'Service Unavailable' })
  const fake = createFakeMainHost({ manifest, appState: { endpoint: 'https://speech.example.com/transcribe' } })
  activate(fake.host)
  const failed = (await fake.methods.read('transcribe' as never, { audio } as never)) as { ok: boolean; message?: string }
  assert.equal(failed.ok, false)
  assert.match(failed.message ?? '', /503/)
})

test('extension.json names the method that the worker serves', () => {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  assert.deepEqual(
    fake.methods.declared().map((method) => method.name),
    manifest.contributes.speechProviders.map((provider) => provider.transcribe),
  )
})

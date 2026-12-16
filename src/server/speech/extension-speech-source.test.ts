import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { ownerInvoker } from '../../main/module-host/extension-invocation'
import { pcm16ToWav } from '../../shared/speech/wav'
import { startWorkerHarness, type WorkerHarness } from '../../../tests/extension-workers'
import { FAKE_SPEECH_PROVIDER } from '../../../tests/speech-provider'
import { createExtensionSpeechSource, speechMethodOwner } from './extension-speech-source'
import { createSpeechService } from './speech-service'

// Dictation through a real worker process: the fixture provider is installed
// and approved, its worker reads the recording from the file that BuildDog
// wrote, and the service cleans and polishes what it answers. A provider
// whose permission is taken away is no longer offered.

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

function serve(settings: { polish?: boolean } = {}) {
  const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'speech-source-')))
  harness = startWorkerHarness([FAKE_SPEECH_PROVIDER])
  const current = harness
  const source = createExtensionSpeechSource({
    plan: () => current.plan,
    kernel: () => current.load.kernel,
    running: (extensionId) => current.workers.status(extensionId)?.state !== 'stopped',
  })
  const speech = createSpeechService({
    source,
    settings: () => ({
      provider: null,
      polish: settings.polish ?? null,
      language: null,
      dictionary: [{ term: 'BuildDog', misspellings: ['build dog'] }],
    }),
    tempRoot: () => tempRoot,
  })
  return { source, speech, tempRoot }
}

const seconds = (count: number) => pcm16ToWav(new Int16Array(16_000 * count))

test('the fixture is offered, hears the recording whole, and its text is cleaned and polished', async () => {
  const { speech } = serve({ polish: true })
  expect(speech.status()).toEqual({
    providers: [
      {
        key: 'local.speech-fixture/fake',
        name: 'Fake speech',
        extensionId: 'local.speech-fixture',
        extensionName: 'Speech fixture',
        polish: true,
        languages: ['en'],
      },
    ],
    selected: 'local.speech-fixture/fake',
    polish: { available: true, enabled: true },
  })
  const answered = await speech.transcribe({ audio: seconds(1), invoker: ownerInvoker(), clientId: 'owner' })
  expect(answered).toEqual({
    ok: true,
    result: {
      raw: 'um, so the the build dog heard 16000 samples knowing BuildDog',
      text: 'so the BuildDog heard 16000 samples knowing BuildDog.',
      polished: true,
      provider: 'local.speech-fixture/fake',
    },
  })
}, 30_000)

test("the provider's failure and a failed polish are told in words", async () => {
  const { speech } = serve({ polish: true })
  const failed = await speech.transcribe({ audio: seconds(4), invoker: ownerInvoker(), clientId: 'owner' })
  expect(failed).toMatchObject({ ok: false, code: 'speech_failed' })
  expect(failed.ok ? '' : failed.message).toMatch(/The speech server is down\./u)

  const unpolished = await speech.transcribe({
    audio: seconds(1),
    context: { before: 'fail polish', after: '' },
    invoker: ownerInvoker(),
    clientId: 'owner',
  })
  expect(unpolished).toMatchObject({ ok: true, result: { polished: false } })
  expect(unpolished.ok && unpolished.result.polishFailed).toMatch(/The model is asleep\./u)
}, 30_000)

test('a provider whose permission is taken away is not offered, and its methods are not for clients', async () => {
  const { source } = serve()
  expect(source.list()).toHaveLength(1)
  expect(speechMethodOwner(harness!.plan, 'local.speech-fixture', 'transcribe')).toBe('Speech fixture')
  expect(speechMethodOwner(harness!.plan, 'local.speech-fixture', 'other')).toBeNull()
  harness!.revoke('local.speech-fixture')
  expect(source.list()).toEqual([])
})

test('the recording file is gone once the worker answered', async () => {
  const { speech, tempRoot } = serve()
  const answered = await speech.transcribe({ audio: seconds(1), invoker: ownerInvoker(), clientId: 'owner' })
  expect(answered.ok).toBe(true)
  expect(readdirSync(tempRoot)).toEqual([])
}, 30_000)

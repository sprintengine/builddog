import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { ownerInvoker } from '../../../../../../main/module-host/extension-invocation'
import { createExtensionSpeechSource } from '../../../../../../server/speech/extension-speech-source'
import { createSpeechService } from '../../../../../../server/speech/speech-service'
import { startWorkerHarness, type WorkerHarness } from '../../../../../../../tests/extension-workers'
import { FAKE_SPEECH_PROVIDER } from '../../../../../../../tests/speech-provider'
import type { ChatSpeechSource } from '../chatServices'
import { createSpeechResampler, speechTakeOf } from './dictationAudio'
import { createDictationSession, type DictationComposer } from './dictationSession'

// The composer's dictation from end to end, with only the microphone and the
// socket stood in for: a second of 48 kHz sound goes through the resampler
// into a WAV file, the session stages it and asks for its text, and the
// speech service hands it to the fixture provider in a real worker process.
// The text that comes back goes in at the cursor, between what was typed.

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

function speechServer() {
  const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'dictation-worker-')))
  harness = startWorkerHarness([FAKE_SPEECH_PROVIDER])
  const current = harness
  const service = createSpeechService({
    source: createExtensionSpeechSource({
      plan: () => current.plan,
      kernel: () => current.load.kernel,
      running: (extensionId) => current.workers.status(extensionId)?.state !== 'stopped',
    }),
    settings: () => ({ provider: null, polish: true, language: null, dictionary: [] }),
    tempRoot: () => tempRoot,
  })
  // What `uploads.begin` and `speech.transcribe` do over the socket.
  const uploads = new Map<string, Uint8Array>()
  const source: ChatSpeechSource = {
    status: async () => service.status(),
    stage: async (wav) => {
      const id = `upload-${uploads.size + 1}`
      uploads.set(id, wav)
      return id
    },
    transcribe: async ({ uploadId, context }) =>
      service.transcribe({
        audio: uploads.get(uploadId)!,
        ...(context ? { context } : {}),
        invoker: ownerInvoker(),
        clientId: 'owner',
      }),
    discard: async (uploadId) => {
      uploads.delete(uploadId)
    },
  }
  return source
}

/** A second of a 220 Hz tone at 48 kHz, in the 128-sample blocks that an AudioWorklet hands over. */
function recordedSecond(): Float32Array[] {
  const resampler = createSpeechResampler(48_000)
  const batches: Float32Array[] = []
  for (let start = 0; start < 48_000; start += 128) {
    const block = new Float32Array(128)
    for (let index = 0; index < 128; index += 1)
      block[index] = 0.3 * Math.sin((2 * Math.PI * 220 * (start + index)) / 48_000)
    batches.push(resampler.push(block))
  }
  return batches
}

test('a recording from the composer comes back from a real provider as text at the cursor', async () => {
  const source = speechServer()
  const draft = { text: 'Fix the bug', caret: 'Fix the '.length }
  const composer = (): DictationComposer<string> => ({
    drawn: true,
    read: () => draft.text,
    caret: () => draft.caret,
    write: (text, caret) => {
      draft.text = text
      draft.caret = caret
    },
    send: () => undefined,
  })
  const failures: string[] = []
  const session = createDictationSession<string>({
    record: async () => ({
      stop: async () => speechTakeOf(recordedSecond(), 16_000 * 60),
      cancel: () => undefined,
    }),
    composer,
    speech: () => source,
    report: {
      microphone: (error) => failures.push(error.message),
      unavailable: (message) => failures.push(message ?? 'unavailable'),
      failed: (message) => failures.push(message),
      polishFailed: (message) => failures.push(message),
    },
    commandId: () => 'command-1',
  })
  const settled = new Promise<void>((resolve) => {
    session.subscribe(() => {
      if (session.getSnapshot().phase === 'idle') resolve()
    })
  })

  session.press()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(session.getSnapshot().phase).toBe('recording')
  session.press()
  await settled

  expect(failures).toEqual([])
  // 16000 samples: the second at 48 kHz reached the worker as a second at 16 kHz.
  // The fixture's polish ends the text with a full stop; the session then
  // spaces it from the words on either side.
  expect(draft.text).toBe('Fix the so the build dog heard 16000 samples. bug')
}, 30_000)

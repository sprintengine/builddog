import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

import { SPEECH_POLISH_TIMEOUT_MS, SPEECH_TRANSCRIBE_TIMEOUT_MS } from '../../../packages/extension-sdk/src/speech'
import type { SpeechSettings } from '../../../packages/studio-protocol/src/speech'
import { ownerInvoker } from '../../main/module-host/extension-invocation'
import { pcm16ToWav } from '../../shared/speech/wav'
import {
  createSpeechService,
  type SpeechCallOutcome,
  type SpeechProviderEntry,
  type SpeechProviderSource,
} from './speech-service'

// Dictation's service: which provider it uses, and what it does to the text
// that the provider answers. The providers here are stand-ins for extension
// workers: each answers from a function, and records what it was handed.

type Call = { extensionId: string; method: string; params: any; timeoutMs: number; fileWhileCalled?: Buffer }

function provider(key: string, extra: Partial<SpeechProviderEntry> = {}): SpeechProviderEntry {
  const [extensionId] = key.split('/')
  return {
    key,
    name: `Speech ${key}`,
    extensionId: extensionId!,
    extensionName: extensionId!,
    polish: extra.polishMethod !== undefined,
    transcribeMethod: 'transcribe',
    ...extra,
  }
}

function setup(options: {
  providers: SpeechProviderEntry[]
  settings?: Partial<SpeechSettings>
  answer?: (call: Call) => SpeechCallOutcome | Promise<SpeechCallOutcome>
}) {
  const calls: Call[] = []
  let settings: SpeechSettings | undefined = options.settings
    ? { provider: null, polish: null, language: null, dictionary: [], ...options.settings }
    : undefined
  let providers = options.providers
  const source: SpeechProviderSource = {
    list: () => providers,
    async call(input) {
      const call: Call = { ...input }
      if (input.method === 'transcribe') {
        const path = (input.params as { audio: { path: string } }).audio.path
        if (existsSync(path)) call.fileWhileCalled = readFileSync(path)
      }
      calls.push(call)
      return options.answer ? options.answer(call) : { ok: true, result: { text: 'hello' } }
    },
  }
  const service = createSpeechService({ source, settings: () => settings })
  const transcribe = (extra: Partial<Parameters<typeof service.transcribe>[0]> = {}) =>
    service.transcribe({ audio: recording, invoker: ownerInvoker(), clientId: 'owner', ...extra })
  return {
    service,
    calls,
    transcribe,
    setSettings: (next: Partial<SpeechSettings>) => {
      settings = { provider: null, polish: null, language: null, dictionary: [], ...settings, ...next }
    },
    setProviders: (next: SpeechProviderEntry[]) => {
      providers = next
    },
  }
}

// Half a second of silence, as a client sends it.
const recording = pcm16ToWav(new Int16Array(8_000))

test('with no provider there is nothing to use, and a transcription is refused in words', async () => {
  const { service, transcribe, calls } = setup({ providers: [] })
  expect(service.status()).toEqual({ providers: [], selected: null, polish: { available: false, enabled: false } })
  const refused = await transcribe()
  expect(refused).toMatchObject({ ok: false, code: 'speech_unavailable' })
  expect(refused.ok ? '' : refused.message).toMatch(
    /Dictation needs a speech engine, and this machine doesn’t have one\./u,
  )
  expect(calls).toEqual([])
})

test('the only provider is used when the person chose none', async () => {
  const { service, transcribe, calls } = setup({ providers: [provider('acme.speech/main')] })
  expect(service.status().selected).toBe('acme.speech/main')
  expect(await transcribe()).toMatchObject({ ok: true, result: { text: 'hello', raw: 'hello', polished: false } })
  expect(calls.map((call) => call.extensionId)).toEqual(['acme.speech'])
})

test('of several providers, the one the person chose is used; with none chosen, none is', async () => {
  const providers = [provider('acme.speech/main'), provider('beta.voice/fast', { transcribeMethod: 'voice.text' })]
  const { service, transcribe, calls, setSettings } = setup({ providers })
  expect(service.status().selected).toBeNull()
  const refused = await transcribe()
  expect(refused).toMatchObject({ ok: false, code: 'speech_unavailable' })
  expect(refused.ok ? '' : refused.message).toMatch(/This machine has more than one speech engine\. Choose one for/u)
  setSettings({ provider: 'beta.voice/fast' })
  expect(service.status().selected).toBe('beta.voice/fast')
  await transcribe()
  expect(calls.map((call) => [call.extensionId, call.method])).toEqual([['beta.voice', 'voice.text']])
})

test('a chosen provider that is gone is never replaced by another one', async () => {
  const { service, transcribe, calls } = setup({
    providers: [provider('acme.speech/main')],
    settings: { provider: 'gone.speech/main' },
  })
  expect(service.status().selected).toBeNull()
  const refused = await transcribe()
  expect(refused).toMatchObject({ ok: false, code: 'speech_unavailable' })
  expect(refused.ok ? '' : refused.message).toMatch(
    /The speech engine you chose for dictation was removed or turned off\./u,
  )
  expect(calls).toEqual([])
})

test('the provider is handed the recording as a file that is gone once it answered, with the format and its length', async () => {
  const { transcribe, calls } = setup({
    providers: [provider('acme.speech/main')],
    settings: {
      language: 'en-GB',
      dictionary: [
        { term: 'BuildDog', misspellings: ['build dog'] },
        { term: 'gRPC', misspellings: [] },
      ],
    },
  })
  await transcribe()
  const [call] = calls
  expect(call?.timeoutMs).toBe(SPEECH_TRANSCRIBE_TIMEOUT_MS)
  expect(call?.params).toMatchObject({
    audio: { format: 'wav', sampleRate: 16_000, channels: 1, bitsPerSample: 16, durationMs: 500 },
    language: 'en-GB',
    vocabulary: ['BuildDog', 'gRPC'],
  })
  expect(Buffer.compare(call!.fileWhileCalled!, Buffer.from(recording))).toBe(0)
  expect(existsSync(call!.params.audio.path)).toBe(false)
})

test('the language that the client names wins over the setting', async () => {
  const { transcribe, calls } = setup({ providers: [provider('acme.speech/main')], settings: { language: 'en' } })
  await transcribe({ language: 'de' })
  expect(calls[0]?.params.language).toBe('de')
})

test('the file is removed when the provider fails too, and the failure is told in words', async () => {
  const { transcribe, calls } = setup({
    providers: [provider('acme.speech/main')],
    answer: () => ({ ok: false, message: 'The speech server could not be reached.' }),
  })
  const failed = await transcribe()
  expect(failed).toMatchObject({ ok: false, code: 'speech_failed' })
  expect(failed.ok ? '' : failed.message).toMatch(/Speech acme\.speech\/main couldn’t turn .* could not be reached/u)
  expect(existsSync(calls[0]!.params.audio.path)).toBe(false)
})

test('a provider that answers something other than text has failed', async () => {
  for (const result of [null, 'hello', { text: 3 }, { text: 'hi', cleaned: 'yes' }]) {
    const { transcribe } = setup({ providers: [provider('acme.speech/main')], answer: () => ({ ok: true, result }) })
    expect(await transcribe()).toMatchObject({ ok: false, code: 'speech_failed' })
  }
})

test('a recording that is not 16 kHz mono 16-bit WAV is refused before a provider hears it', async () => {
  const { transcribe, calls } = setup({ providers: [provider('acme.speech/main')] })
  expect(await transcribe({ audio: new TextEncoder().encode('not a recording') })).toMatchObject({
    ok: false,
    code: 'invalid_params',
  })
  expect(await transcribe({ audio: pcm16ToWav(new Int16Array(10), 44_100) })).toMatchObject({
    ok: false,
    code: 'invalid_params',
  })
  expect(calls).toEqual([])
})

test("BuildDog's cleanup runs on the provider's text, and the dictionary after it", async () => {
  const { transcribe } = setup({
    providers: [provider('acme.speech/main')],
    settings: { dictionary: [{ term: 'BuildDog', misspellings: ['build dog'] }] },
    answer: () => ({ ok: true, result: { text: 'um, open the the build dog settings with dash dash dry run' } }),
  })
  expect(await transcribe()).toMatchObject({
    ok: true,
    result: {
      text: 'open the BuildDog settings with --dry-run',
      raw: 'um, open the the build dog settings with dash dash dry run',
    },
  })
})

test('a provider that cleaned its text is not cleaned again, but the dictionary still applies', async () => {
  const { transcribe } = setup({
    providers: [provider('acme.speech/main')],
    settings: { dictionary: [{ term: 'BuildDog', misspellings: ['build dog'] }] },
    answer: () => ({ ok: true, result: { text: 'um the the build dog', cleaned: true } }),
  })
  expect(await transcribe()).toMatchObject({ ok: true, result: { text: 'um the the BuildDog' } })
})

test('polish runs only when the provider has it and the person turned it on, with the draft around the cursor', async () => {
  const polishing = provider('acme.speech/main', { polishMethod: 'polish' })
  const answer = (call: Call): SpeechCallOutcome =>
    call.method === 'polish'
      ? { ok: true, result: { text: `${call.params.text}, polished.` } }
      : { ok: true, result: { text: 'it works' } }
  const off = setup({ providers: [polishing], answer })
  expect(off.service.status().polish).toEqual({ available: true, enabled: false })
  expect(await off.transcribe()).toMatchObject({ ok: true, result: { text: 'it works', polished: false } })
  expect(off.calls.map((call) => call.method)).toEqual(['transcribe'])

  const on = setup({ providers: [polishing], settings: { polish: true }, answer })
  expect(on.service.status().polish).toEqual({ available: true, enabled: true })
  const answered = await on.transcribe({ context: { before: 'The build', after: '' } })
  expect(answered).toMatchObject({ ok: true, result: { text: 'it works, polished.', raw: 'it works', polished: true } })
  expect(on.calls[1]).toMatchObject({
    method: 'polish',
    timeoutMs: SPEECH_POLISH_TIMEOUT_MS,
    params: { text: 'it works', before: 'The build' },
  })
  expect(on.calls[1]?.params.after).toBeUndefined()

  const without = setup({ providers: [provider('acme.speech/main')], settings: { polish: true }, answer })
  expect(without.service.status().polish).toEqual({ available: false, enabled: true })
  expect(await without.transcribe()).toMatchObject({ ok: true, result: { polished: false } })
  expect(without.calls.map((call) => call.method)).toEqual(['transcribe'])
})

test('a polish that fails or times out gives the text without polish, and says why', async () => {
  const polishing = provider('acme.speech/main', { polishMethod: 'polish' })
  for (const polished of [
    { ok: false, message: 'acme.speech didn’t answer within 30s.' } as const,
    { ok: true, result: { nope: true } } as const,
  ]) {
    const { transcribe } = setup({
      providers: [polishing],
      settings: { polish: true },
      answer: (call) => (call.method === 'polish' ? polished : { ok: true, result: { text: 'it works' } }),
    })
    const answered = await transcribe()
    expect(answered).toMatchObject({ ok: true, result: { text: 'it works', polished: false } })
    expect(answered.ok && answered.result.polishFailed).toMatch(
      /couldn’t tidy up the text, so this is exactly what it heard\./u,
    )
  }
})

test('nothing heard is no text, and is not polished', async () => {
  const { transcribe, calls } = setup({
    providers: [provider('acme.speech/main', { polishMethod: 'polish' })],
    settings: { polish: true },
    answer: () => ({ ok: true, result: { text: ' uh ' } }),
  })
  expect(await transcribe()).toMatchObject({ ok: true, result: { text: '', polished: false } })
  expect(calls.map((call) => call.method)).toEqual(['transcribe'])
})

test('a call that throws is a failure, not a crash', async () => {
  const { transcribe } = setup({
    providers: [provider('acme.speech/main')],
    answer: () => {
      throw new Error('worker stopped')
    },
  })
  expect(await transcribe()).toMatchObject({ ok: false, code: 'speech_failed' })
})

test('listeners hear the status when it changes, and not when it does not', () => {
  const { service, setProviders, setSettings } = setup({ providers: [] })
  const heard: Array<string | null> = []
  const stop = service.onChanged((status) => heard.push(status.selected))
  service.recheck()
  expect(heard).toEqual([])
  setProviders([provider('acme.speech/main')])
  service.recheck()
  service.recheck()
  expect(heard).toEqual(['acme.speech/main'])
  setSettings({ provider: 'other.speech/main' })
  service.recheck()
  expect(heard).toEqual(['acme.speech/main', null])
  stop()
  setProviders([])
  service.recheck()
  expect(heard).toHaveLength(2)
})

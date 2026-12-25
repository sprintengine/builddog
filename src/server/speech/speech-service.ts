import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  SPEECH_AUDIO_FORMAT,
  SPEECH_POLISH_TIMEOUT_MS,
  SPEECH_TRANSCRIBE_TIMEOUT_MS,
  speechPolishResultProblem,
  speechTranscribeResultProblem,
  type SpeechPolishParams,
  type SpeechTranscribeParams,
} from '../../../packages/extension-sdk/src/speech'
import type {
  SpeechSettings,
  StudioSpeechProvider,
  StudioSpeechStatus,
  StudioSpeechTranscription,
} from '../../../packages/studio-protocol/src/speech'
import type { ExtensionInvoker } from '../../main/module-host/extension-invocation'
import { applySpeechDictionary, cleanTranscript, speechVocabulary } from '../../shared/speech/cleanup'
import { effectiveSpeechSettings } from '../../shared/speech/settings'
import { isSpeechWav, readSpeechWav } from '../../shared/speech/wav'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

const words = copy.server.speech

// Dictation on one BuildDog server: the speech providers that its extensions
// contribute, and the one call that turns a recording into text.
//
// A provider is a pair of worker methods that an extension names in
// `contributes.speechProviders` (the SDK's speech.ts). The service lists the
// providers of the extensions that may run here now, picks the one that the
// person chose in their settings (or the only one, when they chose none),
// and never uses another in its place: when the chosen one is gone, a
// transcription is refused in words, so the person never has their voice sent
// somewhere that they did not choose.
//
// A transcription writes the recording to a temporary file, which the
// provider's worker reads by its path, and removes it once the call is
// answered, whatever the answer. The recording is not handed over the
// worker's channel: one channel carries every call into a worker, and a
// recording of several megabytes held in one message would keep the others
// waiting while it crosses. A path also lets the worker stream the file to its
// speech server, rather than hold all of it at once.
//
// Then BuildDog's own cleanup runs (shared/speech/cleanup.ts), unless the
// provider says that it already cleaned the text, and the person's dictionary
// is applied either way. When the provider polishes and the person turned
// polish on, the cleaned text is polished; a polish that fails leaves the
// cleaned text, and the answer says why.

/** A provider as the service holds it: what clients are told, and its worker's methods. */
export type SpeechProviderEntry = StudioSpeechProvider & {
  /** The worker method that transcribes. */
  transcribeMethod: string
  /** The worker method that polishes, when it has one. */
  polishMethod?: string
}

/** What a provider's worker method answered: its result, or why it did not. */
export type SpeechCallOutcome = { ok: true; result: unknown } | { ok: false; message: string }

/** Where the providers come from: the extensions of this server, as they stand now. */
export type SpeechProviderSource = {
  /** The providers of every extension that is switched on, approved and allowed `speech:provide` here. */
  list(): SpeechProviderEntry[]
  /** Call one of a provider's worker methods, as `invoker`, answered within `timeoutMs`. */
  call(input: {
    extensionId: string
    method: string
    params: unknown
    timeoutMs: number
    invoker: ExtensionInvoker
    clientId: string
  }): Promise<SpeechCallOutcome>
}

export type SpeechTranscribeInput = {
  /** The recording's bytes: a WAV file. */
  audio: Uint8Array
  language?: string
  context?: { before?: string; after?: string }
  /** Who asked, on whose behalf the worker runs. */
  invoker: ExtensionInvoker
  clientId: string
}

export type SpeechTranscribeOutcome =
  | { ok: true; result: StudioSpeechTranscription }
  | { ok: false; code: 'speech_unavailable' | 'speech_failed' | 'invalid_params'; message: string }

export type SpeechService = {
  status(): StudioSpeechStatus
  transcribe(input: SpeechTranscribeInput): Promise<SpeechTranscribeOutcome>
  /** Hear the status each time that it changes; returns the unsubscriber. */
  onChanged(listener: (status: StudioSpeechStatus) => void): () => void
  /** Something that the status is read from may have changed: listeners hear it when it did. */
  recheck(): void
}

export type SpeechServiceOptions = {
  source: SpeechProviderSource
  /** The person's dictation settings as they stand now. */
  settings: () => SpeechSettings | undefined
  /** Where the recordings are written for a provider to read; a fresh folder each time. */
  tempRoot?: () => string
  log?: (message: string) => void
}

/** The provider that a transcription uses, or why there is none. */
function selectProvider(
  providers: readonly SpeechProviderEntry[],
  chosen: string | null,
): { ok: true; provider: SpeechProviderEntry } | { ok: false; message: string } {
  if (chosen !== null) {
    const provider = providers.find((candidate) => candidate.key === chosen)
    return provider ? { ok: true, provider } : { ok: false, message: words.chosenProviderIsGone }
  }
  if (providers.length === 1) return { ok: true, provider: providers[0]! }
  return { ok: false, message: providers.length === 0 ? words.noProvider : words.severalProvidersNoneChosen }
}

const publicView = ({ transcribeMethod: _t, polishMethod: _p, ...view }: SpeechProviderEntry): StudioSpeechProvider =>
  view

export function createSpeechService(options: SpeechServiceOptions): SpeechService {
  const listeners = new Set<(status: StudioSpeechStatus) => void>()
  let last = ''

  const providers = (): SpeechProviderEntry[] =>
    [...options.source.list()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

  function status(): StudioSpeechStatus {
    const listed = providers()
    const settings = effectiveSpeechSettings(options.settings())
    const selected = selectProvider(listed, settings.provider)
    const available = selected.ok && selected.provider.polishMethod !== undefined
    return {
      providers: listed.map(publicView),
      selected: selected.ok ? selected.provider.key : null,
      polish: { available, enabled: settings.polish },
    }
  }

  async function callProvider(
    provider: SpeechProviderEntry,
    method: string,
    params: unknown,
    timeoutMs: number,
    input: SpeechTranscribeInput,
  ): Promise<SpeechCallOutcome> {
    try {
      return await options.source.call({
        extensionId: provider.extensionId,
        method,
        params,
        timeoutMs,
        invoker: input.invoker,
        clientId: input.clientId,
      })
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  }

  async function transcribe(input: SpeechTranscribeInput): Promise<SpeechTranscribeOutcome> {
    const settings = effectiveSpeechSettings(options.settings())
    const selected = selectProvider(providers(), settings.provider)
    if (!selected.ok) return { ok: false, code: 'speech_unavailable', message: selected.message }
    const provider = selected.provider
    const wav = readSpeechWav(input.audio)
    if (!isSpeechWav(wav)) return { ok: false, code: 'invalid_params', message: words.notTheRightAudio }

    const language = input.language ?? settings.language ?? undefined
    const vocabulary = speechVocabulary(settings.dictionary)
    const folder = await mkdtemp(join(options.tempRoot?.() ?? tmpdir(), 'builddog-speech-'))
    let answered: SpeechCallOutcome
    try {
      const path = join(folder, 'recording.wav')
      await writeFile(path, input.audio, { mode: 0o600 })
      const params: SpeechTranscribeParams = {
        audio: { path, ...SPEECH_AUDIO_FORMAT, durationMs: wav.durationMs },
        ...(language ? { language } : {}),
        ...(vocabulary.length > 0 ? { vocabulary } : {}),
      }
      answered = await callProvider(provider, provider.transcribeMethod, params, SPEECH_TRANSCRIBE_TIMEOUT_MS, input)
    } finally {
      await rm(folder, { recursive: true, force: true }).catch((error: unknown) =>
        options.log?.(`could not remove a recording's folder ${folder}: ${String(error)}`),
      )
    }
    if (!answered.ok)
      return { ok: false, code: 'speech_failed', message: words.providerFailed(provider.name, answered.message) }
    const problem = speechTranscribeResultProblem(answered.result)
    if (problem) return { ok: false, code: 'speech_failed', message: words.providerAnsweredBadly(provider.name) }
    const result = answered.result as { text: string; cleaned?: boolean }

    const raw = result.text
    const cleaned = result.cleaned === true ? raw.trim() : cleanTranscript(raw, { language: language ?? null })
    const text = applySpeechDictionary(cleaned, settings.dictionary)
    const transcription: StudioSpeechTranscription = { text, raw, polished: false, provider: provider.key }
    if (!settings.polish || provider.polishMethod === undefined || text.length === 0)
      return { ok: true, result: transcription }

    const polishParams: SpeechPolishParams = {
      text,
      ...(input.context?.before ? { before: input.context.before } : {}),
      ...(input.context?.after ? { after: input.context.after } : {}),
      ...(vocabulary.length > 0 ? { vocabulary } : {}),
    }
    const polished = await callProvider(provider, provider.polishMethod, polishParams, SPEECH_POLISH_TIMEOUT_MS, input)
    if (!polished.ok) {
      options.log?.(`${provider.key} could not polish: ${polished.message}`)
      return {
        ok: true,
        result: { ...transcription, polishFailed: words.polishFailed(provider.name, polished.message) },
      }
    }
    if (speechPolishResultProblem(polished.result) !== null)
      return { ok: true, result: { ...transcription, polishFailed: words.polishAnsweredBadly(provider.name) } }
    return { ok: true, result: { ...transcription, text: (polished.result as { text: string }).text, polished: true } }
  }

  return {
    status,
    transcribe,
    onChanged(listener) {
      // What the first listener is told about from here on is a change from now.
      if (listeners.size === 0) last = JSON.stringify(status())
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    recheck() {
      if (listeners.size === 0) return
      const now = status()
      const seen = JSON.stringify(now)
      if (seen === last) return
      last = seen
      for (const listener of [...listeners]) {
        try {
          listener(now)
        } catch (error) {
          options.log?.(`a dictation status could not be sent to a client: ${String(error)}`)
        }
      }
    },
  }
}

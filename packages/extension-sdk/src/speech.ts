// Speech providers (`contributes.speechProviders`): the engine behind
// BuildDog's dictation. BuildDog owns everything that a person sees and does
// (the microphone, the recording, the shortcuts, putting the text where the
// cursor is, and the phone), and an extension only turns audio into text, the
// way a printer driver only talks to the printer.
//
// A provider is two methods that the extension's worker serves with
// `studio.registerMethods`, named in extension.json:
//
// - `transcribe` is handed a recording and answers its text. BuildDog writes
//   the recording to a temporary file and hands the worker its path, and
//   deletes the file once the call is answered. The worker reads the file and
//   sends it to the speech engine that it talks to.
// - `polish` (optional) is handed text that BuildDog already cleaned, with the
//   words around the cursor, and answers a tidier version. BuildDog calls it
//   only when the person turned polish on.
//
// BuildDog calls these methods itself, and no window, phone or other client
// may call them through `extension.read` or `extension.operate`. Register
// both with `access: 'read'`.
//
// This file holds the shapes, the limits and the validators that both sides
// read, so that an author's worker and BuildDog cannot disagree about a call.
// Pure (no Node APIs, no values imported from index).

import type { ModuleMethodAnswer, ModuleMethodParsed, ModuleMethodRegistration } from './methods.js'

/** The only audio that BuildDog hands a provider: a WAV file of 16 kHz, mono, 16-bit PCM. */
export const SPEECH_AUDIO_FORMAT = Object.freeze({
  format: 'wav',
  sampleRate: 16_000,
  channels: 1,
  bitsPerSample: 16,
} as const)

/**
 * How long `transcribe` may take before BuildDog gives up on it. A long
 * recording takes a while to transcribe, so this is longer than the 30 seconds
 * that every other call into a worker gets.
 */
export const SPEECH_TRANSCRIBE_TIMEOUT_MS = 120_000

/** How long `polish` may take. When it takes longer, the person gets the text without polish. */
export const SPEECH_POLISH_TIMEOUT_MS = 30_000

/** The most characters of the draft before and after the cursor that `polish` is handed. */
export const SPEECH_CONTEXT_MAX_CHARS = 1_000

/** The most terms that `vocabulary` holds. */
export const SPEECH_VOCABULARY_MAX_TERMS = 500

/** The longest term in `vocabulary`. */
export const SPEECH_TERM_MAX_CHARS = 100

/** The longest text that a provider may answer. */
export const SPEECH_TEXT_MAX_CHARS = 100_000

/** The recording that `transcribe` is handed. */
export type SpeechAudio = {
  /**
   * The absolute path of a WAV file on the machine that runs the worker.
   * BuildDog deletes it once the call is answered, so read it during the call.
   */
  path: string
  format: 'wav'
  sampleRate: 16_000
  channels: 1
  bitsPerSample: 16
  /** How long the recording is, in milliseconds. */
  durationMs: number
}

/** What `transcribe` is handed. */
export type SpeechTranscribeParams = {
  audio: SpeechAudio
  /**
   * The language that the person speaks, as a BCP 47 tag such as `en` or
   * `de-CH`, when the person or the client chose one. Absent means that the
   * provider decides, or detects it.
   */
  language?: string
  /**
   * Words and names that the person uses, from their dictionary in BuildDog:
   * hints for the engine, such as product names and colleagues' names. Absent
   * when the dictionary is empty.
   */
  vocabulary?: string[]
}

/** What `transcribe` answers. */
export type SpeechTranscribeResult = {
  /** What was said, as text. An empty string means that nothing was heard. */
  text: string
  /**
   * The provider already tidied the text: it took out fillers such as "um"
   * and fixed spacing. BuildDog then leaves out its own cleanup, but still
   * applies the person's dictionary.
   */
  cleaned?: boolean
}

/** What `polish` is handed. */
export type SpeechPolishParams = {
  /** The text that BuildDog cleaned. */
  text: string
  /** Up to `SPEECH_CONTEXT_MAX_CHARS` characters of the draft just before the cursor. */
  before?: string
  /** Up to `SPEECH_CONTEXT_MAX_CHARS` characters of the draft just after the cursor. */
  after?: string
  /** The person's dictionary terms, as in `transcribe`. */
  vocabulary?: string[]
}

/** What `polish` answers. */
export type SpeechPolishResult = {
  /** The polished text. It replaces the cleaned text, so answer the whole of it. */
  text: string
}

/** The contract of a `transcribe` method, for `studio.registerMethods`. */
export type SpeechTranscribeContract = {
  access: 'read'
  params: SpeechTranscribeParams
  result: SpeechTranscribeResult
}

/** The contract of a `polish` method, for `studio.registerMethods`. */
export type SpeechPolishContract = { access: 'read'; params: SpeechPolishParams; result: SpeechPolishResult }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A BCP 47 language tag, as `transcribe` takes it: `en`, `pt-BR`, `zh-Hant-TW`. */
export const SPEECH_LANGUAGE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/

/** Whether a value is a language tag that `transcribe` takes. */
export function isSpeechLanguage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 35 && SPEECH_LANGUAGE_RE.test(value)
}

function vocabularyOf(value: unknown): string[] | undefined | null {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > SPEECH_VOCABULARY_MAX_TERMS) return null
  for (const term of value) if (typeof term !== 'string' || term.length > SPEECH_TERM_MAX_CHARS) return null
  return [...(value as string[])]
}

function contextOf(value: unknown): string | undefined | null {
  if (value === undefined) return undefined
  return typeof value === 'string' && value.length <= SPEECH_CONTEXT_MAX_CHARS ? value : null
}

/**
 * Read what `transcribe` was handed, for the method's `params` validator. It
 * holds the call to the shape above, so a handler can trust what it is given.
 */
export function parseSpeechTranscribeParams(value: unknown): ModuleMethodParsed<SpeechTranscribeParams> {
  if (!isRecord(value) || !isRecord(value.audio)) return { ok: false, message: '"audio" describes the recording.' }
  const audio = value.audio
  if (typeof audio.path !== 'string' || audio.path.length === 0)
    return { ok: false, message: '"audio.path" is the path of the recording.' }
  if (
    audio.format !== SPEECH_AUDIO_FORMAT.format ||
    audio.sampleRate !== SPEECH_AUDIO_FORMAT.sampleRate ||
    audio.channels !== SPEECH_AUDIO_FORMAT.channels ||
    audio.bitsPerSample !== SPEECH_AUDIO_FORMAT.bitsPerSample
  )
    return { ok: false, message: 'The recording is a WAV file of 16 kHz, mono, 16-bit PCM.' }
  if (typeof audio.durationMs !== 'number' || !Number.isFinite(audio.durationMs) || audio.durationMs < 0)
    return { ok: false, message: '"audio.durationMs" is how long the recording is.' }
  if (value.language !== undefined && !isSpeechLanguage(value.language))
    return { ok: false, message: '"language" is a BCP 47 language tag, such as "en".' }
  const vocabulary = vocabularyOf(value.vocabulary)
  if (vocabulary === null)
    return { ok: false, message: `"vocabulary" lists at most ${SPEECH_VOCABULARY_MAX_TERMS} terms.` }
  return {
    ok: true,
    params: {
      audio: {
        path: audio.path,
        format: SPEECH_AUDIO_FORMAT.format,
        sampleRate: SPEECH_AUDIO_FORMAT.sampleRate,
        channels: SPEECH_AUDIO_FORMAT.channels,
        bitsPerSample: SPEECH_AUDIO_FORMAT.bitsPerSample,
        durationMs: audio.durationMs,
      },
      ...(value.language === undefined ? {} : { language: value.language }),
      ...(vocabulary === undefined ? {} : { vocabulary }),
    },
  }
}

/** Read what `polish` was handed, for the method's `params` validator. */
export function parseSpeechPolishParams(value: unknown): ModuleMethodParsed<SpeechPolishParams> {
  if (!isRecord(value) || typeof value.text !== 'string' || value.text.length > SPEECH_TEXT_MAX_CHARS)
    return { ok: false, message: '"text" is the text to polish.' }
  const before = contextOf(value.before)
  const after = contextOf(value.after)
  if (before === null || after === null)
    return { ok: false, message: `"before" and "after" hold at most ${SPEECH_CONTEXT_MAX_CHARS} characters.` }
  const vocabulary = vocabularyOf(value.vocabulary)
  if (vocabulary === null)
    return { ok: false, message: `"vocabulary" lists at most ${SPEECH_VOCABULARY_MAX_TERMS} terms.` }
  return {
    ok: true,
    params: {
      text: value.text,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
      ...(vocabulary === undefined ? {} : { vocabulary }),
    },
  }
}

/** Why a `transcribe` answer is not one that BuildDog takes, or null when it is. */
export function speechTranscribeResultProblem(value: unknown): string | null {
  if (!isRecord(value) || typeof value.text !== 'string') return 'must be an object with "text", a string.'
  if (value.text.length > SPEECH_TEXT_MAX_CHARS) return `"text" must hold at most ${SPEECH_TEXT_MAX_CHARS} characters.`
  if (value.cleaned !== undefined && typeof value.cleaned !== 'boolean') return '"cleaned" must be true or false.'
  return null
}

/** Why a `polish` answer is not one that BuildDog takes, or null when it is. */
export function speechPolishResultProblem(value: unknown): string | null {
  if (!isRecord(value) || typeof value.text !== 'string') return 'must be an object with "text", a string.'
  if (value.text.length > SPEECH_TEXT_MAX_CHARS) return `"text" must hold at most ${SPEECH_TEXT_MAX_CHARS} characters.`
  return null
}

/** The handlers of a speech provider: plain functions that answer their result, or throw with a sentence. */
export type SpeechProviderHandlers = {
  transcribe(params: SpeechTranscribeParams): SpeechTranscribeResult | Promise<SpeechTranscribeResult>
  polish?(params: SpeechPolishParams): SpeechPolishResult | Promise<SpeechPolishResult>
}

/** The code that a handler's thrown error is answered with. */
export const SPEECH_PROVIDER_FAILED = 'speech_failed'

function answered<R>(
  run: () => R | Promise<R>,
): Promise<ModuleMethodAnswer<{ access: 'read'; params: unknown; result: R }>> {
  return Promise.resolve()
    .then(run)
    .then(
      (result) => ({ ok: true as const, result }),
      (error: unknown) => ({
        ok: false as const,
        code: SPEECH_PROVIDER_FAILED,
        message: error instanceof Error && error.message ? error.message : String(error),
      }),
    )
}

/**
 * The method registrations for a speech provider, for `studio.registerMethods`:
 * each validates its params with the parsers above and answers what its
 * handler returns, or the handler's error as a refusal with its message. The
 * names are the ones extension.json gives the provider, `transcribe` and
 * `polish` unless you say otherwise.
 *
 *   studio.registerMethods(speechProviderMethods({ transcribe: async ({ audio }) => ({ text: await send(audio.path) }) }))
 */
export function speechProviderMethods(
  handlers: SpeechProviderHandlers,
  names: { transcribe?: string; polish?: string } = {},
): Record<string, ModuleMethodRegistration> {
  const methods: Record<string, ModuleMethodRegistration> = {
    [names.transcribe ?? 'transcribe']: {
      access: 'read',
      params: parseSpeechTranscribeParams,
      handler: (params) => answered(() => handlers.transcribe(params as SpeechTranscribeParams)),
    },
  }
  const polish = handlers.polish
  if (polish)
    methods[names.polish ?? 'polish'] = {
      access: 'read',
      params: parseSpeechPolishParams,
      handler: (params) => answered(() => polish(params as SpeechPolishParams)),
    }
  return methods
}

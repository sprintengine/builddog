import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_SPEECH_CAPABILITY } from './handshake.js'

// Dictation: a client records the person, sends the recording to a BuildDog,
// and gets the text back to put where the cursor is. The engine that turns the
// recording into text is an extension's speech provider
// (`contributes.speechProviders` in the extension SDK), installed and run on
// the BuildDog that the client asks. BuildDog owns the rest: the recording's
// format, the cleanup of the text, the person's dictionary, and polish.
//
// One path for every client. The desktop's own window, a paired desktop's
// window, a browser tab and the phone all do the same three steps:
//
//   1. `uploads.begin { purpose: 'audio', mediaType: 'audio/wav', byteLength }`,
//      then `uploads.append` pieces, as for a picture. The recording is a WAV
//      file of 16 kHz, mono, 16-bit PCM (`STUDIO_SPEECH_AUDIO`).
//   2. `speech.transcribe { commandId, uploadId, language?, context? }`.
//   3. Put `text` in the draft.
//
// `speech.status` says which providers this BuildDog has and which one it
// uses, and `speech.changed` pushes the same answer whenever it changes (an
// extension installed, switched on or off, or the person's choice changed),
// so that a client shows its microphone only while there is a provider.
//
// A client asks the BuildDog that holds the chat, so that the chat's
// providers, dictionary and polish are the same from every client. The text
// comes back to the client, so the BuildDog that transcribes need not be the
// one that runs the chat: where the chat's BuildDog has no provider, a desktop
// window dictates through its own BuildDog, which runs on the same computer as
// the window. A browser tab never does that, because the BuildDog that serves
// it may be a third machine, and the person would not know that it heard
// them. The phone dictates through the machine that it is paired with.
//
// Behind the `speech` capability. Reading the status needs
// `conversation:read`; transcribing needs `conversation:operate`, as sending a
// message does, so a phone that may drive the chats may dictate into them.

/** The audio that `speech.transcribe` takes: what `uploads.begin` with `purpose: 'audio'` stages. */
export const STUDIO_SPEECH_AUDIO = Object.freeze({
  mediaType: 'audio/wav',
  sampleRate: 16_000,
  channels: 1,
  bitsPerSample: 16,
  /**
   * The largest recording: 32 MiB, a little over 17 minutes at 16 kHz, mono,
   * 16-bit (about 1.9 MB a minute).
   */
  maxBytes: 32 * 1024 * 1024,
} as const)

/** The most characters of the draft before and after the cursor that `context` carries. */
export const STUDIO_SPEECH_CONTEXT_MAX_CHARS = 1_000

/** One speech provider that an extension on this BuildDog contributes. */
export type StudioSpeechProvider = {
  /** `<extension's install key>/<provider id>`: what `SpeechSettings.provider` names. */
  key: string
  /** Its name, as its extension.json says it. */
  name: string
  /** The extension that contributes it: its install key and its name. */
  extensionId: string
  extensionName: string
  /** Whether it can polish text (it names a `polish` method). */
  polish: boolean
  /** The languages it understands, as BCP 47 tags; absent when it takes any. */
  languages?: string[]
}

/** What this BuildDog's dictation stands at. */
export type StudioSpeechStatus = {
  /**
   * Every provider that the extensions switched on and approved here
   * contribute, in a stable order. Empty when there is none: the client
   * shows no microphone.
   */
  providers: StudioSpeechProvider[]
  /**
   * The key of the provider that `speech.transcribe` uses: the one the person
   * chose, or the only one when they chose none. Null when there is none to
   * use: no provider, several with none chosen, or the one chosen is gone.
   * BuildDog never uses another provider in its place.
   */
  selected: string | null
  /** Whether the selected provider polishes text, and the person turned polish on. */
  polish: { available: boolean; enabled: boolean }
}

/** The text that a recording came to. */
export type StudioSpeechTranscription = {
  /** What to put in the draft: cleaned, with the dictionary applied, and polished when that ran. */
  text: string
  /** What the provider answered, before anything else was done to it. */
  raw: string
  /** Whether `text` is the provider's polish of it. */
  polished: boolean
  /**
   * Polish was asked for and did not finish (it failed, timed out or answered
   * something that was not text): `text` is the text without polish, and this
   * says why in a sentence for the person.
   */
  polishFailed?: string
  /** The key of the provider that transcribed it. */
  provider: string
}

/** The person's dictation settings on this BuildDog, kept in its launch settings (`AgentLaunchSettings.speech`). */
export type SpeechSettings = {
  /**
   * The provider to use, by its key (`StudioSpeechProvider.key`). Null until
   * the person chooses, which reads as the only provider there is.
   */
  provider: string | null
  /** Whether the provider's polish runs. Null reads as off. */
  polish: boolean | null
  /**
   * The language that the person speaks, as a BCP 47 tag, handed to the
   * provider when a client names none. Null lets the provider decide.
   */
  language: string | null
  /**
   * The person's dictionary: terms that the provider is handed as hints
   * (`vocabulary`), each with the ways that it is misheard, which BuildDog
   * replaces with the term on whole words in any case.
   */
  dictionary: SpeechDictionaryEntry[]
}

/** One term of the person's dictionary. */
export type SpeechDictionaryEntry = { term: string; misspellings: string[] }

/** The most terms the dictionary keeps, and the longest term or misspelling. */
export const SPEECH_DICTIONARY_LIMITS = Object.freeze({ terms: 500, misspellings: 20, chars: 100 } as const)

/** Why `speech.transcribe` was refused, beyond the request's own codes. */
export type StudioSpeechRefusal =
  /** No provider to use: none here, several and none chosen, or the one chosen is gone or switched off. */
  | 'speech_unavailable'
  /** The provider failed, timed out or answered something that was not text. The message says which, in words. */
  | 'speech_failed'
  /** The upload is not one this client staged, or not a finished one. */
  | 'not_found'

export type StudioSpeechMethodMap = {
  /** The providers here, the one in use, and whether it polishes. */
  'speech.status': { params: Record<string, never>; result: StudioSpeechStatus }
  /**
   * Turn a staged recording into text with the selected provider: its text,
   * cleaned by BuildDog's rules unless the provider cleaned it, with the
   * person's dictionary applied, then polished when the provider polishes and
   * the person turned polish on. A polish that fails returns the text without
   * it and says why in `polishFailed`. The upload is spent by the call, and a
   * retry under the same command id is answered with the first answer.
   */
  'speech.transcribe': {
    params: {
      commandId: string
      uploadId: string
      /** The language spoken, as a BCP 47 tag; absent, the person's setting, else the provider decides. */
      language?: string
      /** The draft around the cursor, for polish: at most `STUDIO_SPEECH_CONTEXT_MAX_CHARS` each. */
      context?: { before?: string; after?: string }
    }
    result: StudioSpeechTranscription
    errors: StudioSpeechRefusal
  }
}

export type StudioSpeechMethod = keyof StudioSpeechMethodMap

export type StudioSpeechTopicMap = {
  /** `speech.status`'s answer, whole, each time that it changes. */
  'speech.changed': { params: Record<string, never>; payload: StudioSpeechStatus; stream: 'push' }
}

// ── Reading what a client sent ──────────────────────────────────────────────

const ID = /^[A-Za-z0-9_.:-]{1,200}$/u
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u

/** Whether a value is a BCP 47 language tag that `speech.transcribe` takes. */
export function isStudioSpeechLanguage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 35 && LANGUAGE.test(value)
}

function context(value: unknown): { before?: string; after?: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { before, after } = value as Record<string, unknown>
  const fits = (text: unknown) =>
    text === undefined || (typeof text === 'string' && text.length <= STUDIO_SPEECH_CONTEXT_MAX_CHARS)
  if (!fits(before) || !fits(after)) return null
  return {
    ...(before === undefined ? {} : { before: before as string }),
    ...(after === undefined ? {} : { after: after as string }),
  }
}

export const STUDIO_SPEECH_METHODS: StudioMethodTable<StudioSpeechMethodMap> = {
  'speech.status': {
    scope: 'conversation:read',
    mutation: false,
    capability: STUDIO_SPEECH_CAPABILITY,
    params: studioNoParams,
  },
  'speech.transcribe': {
    scope: 'conversation:operate',
    mutation: true,
    capability: STUDIO_SPEECH_CAPABILITY,
    params: (value) => {
      if (!(typeof value.commandId === 'string' && value.commandId.length > 0 && value.commandId.length <= 200))
        return refuse('"commandId" must be a string of 1 to 200 characters.')
      if (!(typeof value.uploadId === 'string' && ID.test(value.uploadId)))
        return refuse('"uploadId" names the recording that this client staged.')
      if (value.language !== undefined && !isStudioSpeechLanguage(value.language))
        return refuse('"language" is a BCP 47 language tag, such as "en" or "pt-BR".')
      const around = value.context === undefined ? undefined : context(value.context)
      if (around === null)
        return refuse(
          `"context" is { before, after }, each at most ${STUDIO_SPEECH_CONTEXT_MAX_CHARS} characters of the draft.`,
        )
      return studioParams({
        commandId: value.commandId,
        uploadId: value.uploadId,
        ...(value.language === undefined ? {} : { language: value.language as string }),
        ...(around === undefined ? {} : { context: around }),
      })
    },
  },
}

export const STUDIO_SPEECH_TOPICS: StudioTopicTable<StudioSpeechTopicMap> = {
  'speech.changed': {
    scope: 'conversation:read',
    capability: STUDIO_SPEECH_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
}

// The person's dictation settings, kept in a BuildDog's launch settings
// (`AgentLaunchSettings.speech`), because that BuildDog transcribes with no
// window open: the phone dictates through it. They are written with
// `launchSettings.update { patch: { speech } }` and read with
// `launchSettings.get`, as every other launch setting is.
//
// - `provider`: the key of the speech provider to use, or null for the only
//   one there is.
// - `polish`: whether the provider's polish runs; null reads as off.
// - `language`: the language spoken, as a BCP 47 tag; null lets the provider
//   decide.
// - `dictionary`: terms, each with the ways that it is misheard.
//
// A patch replaces each member that it names; `dictionary` is replaced whole.
// String-only, with no Node APIs, so that every process can share it.

import {
  SPEECH_DICTIONARY_LIMITS,
  isStudioSpeechLanguage,
  type SpeechDictionaryEntry,
  type SpeechSettings,
} from '../../../packages/studio-protocol/src/speech'

export type { SpeechDictionaryEntry, SpeechSettings }

/** The settings with every member that nobody chose read as its default. */
export type EffectiveSpeechSettings = {
  provider: string | null
  polish: boolean
  language: string | null
  dictionary: SpeechDictionaryEntry[]
}

const NO_CHOICES: SpeechSettings = { provider: null, polish: null, language: null, dictionary: [] }

export function effectiveSpeechSettings(settings: SpeechSettings | null | undefined): EffectiveSpeechSettings {
  return {
    provider: settings?.provider ?? null,
    polish: settings?.polish ?? false,
    language: settings?.language ?? null,
    dictionary: settings?.dictionary ?? [],
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A word or phrase of the dictionary: trimmed, on one line, and not too long. Null when it is not one. */
function phrase(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/gu, ' ').trim()
  return trimmed && trimmed.length <= SPEECH_DICTIONARY_LIMITS.chars ? trimmed : null
}

/**
 * The dictionary from any payload: an entry without a term is dropped, a
 * misspelling that is not text or that is the term itself is dropped, and the
 * lists are held to their limits. A term listed twice keeps its first entry.
 */
export function normalizeSpeechDictionary(raw: unknown): SpeechDictionaryEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: SpeechDictionaryEntry[] = []
  const terms = new Set<string>()
  for (const item of raw) {
    if (entries.length >= SPEECH_DICTIONARY_LIMITS.terms) break
    if (!isRecord(item)) continue
    const term = phrase(item.term)
    if (!term || terms.has(term)) continue
    terms.add(term)
    const seen = new Set<string>([term.toLowerCase()])
    const misspellings: string[] = []
    for (const candidate of Array.isArray(item.misspellings) ? item.misspellings : []) {
      const misspelling = phrase(candidate)
      if (!misspelling || seen.has(misspelling.toLowerCase())) continue
      seen.add(misspelling.toLowerCase())
      misspellings.push(misspelling)
      if (misspellings.length >= SPEECH_DICTIONARY_LIMITS.misspellings) break
    }
    entries.push({ term, misspellings })
  }
  return entries
}

/** The key of a provider: `<publisher>.<id>/<provider id>`, or close enough to keep. */
function providerKey(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed && trimmed.length <= 200 && /^[^\s/]+\/[^\s/]+$/u.test(trimmed) ? trimmed : undefined
}

/** A patch of the settings, from any payload: a member of the wrong shape is dropped. Null when nothing is left. */
export function normalizeSpeechSettingsPatch(raw: unknown): Partial<SpeechSettings> | null {
  if (!isRecord(raw)) return null
  const patch: Partial<SpeechSettings> = {}
  const provider = providerKey(raw.provider)
  if (provider !== undefined) patch.provider = provider
  if (raw.polish === null || typeof raw.polish === 'boolean') patch.polish = raw.polish
  if (raw.language === null) patch.language = null
  else if (isStudioSpeechLanguage(raw.language)) patch.language = raw.language
  if (raw.dictionary === null) patch.dictionary = []
  else if (Array.isArray(raw.dictionary)) patch.dictionary = normalizeSpeechDictionary(raw.dictionary)
  return Object.keys(patch).length > 0 ? patch : null
}

/** The settings as stored, from any payload; undefined when nothing was ever chosen. */
export function normalizeSpeechSettings(raw: unknown): SpeechSettings | undefined {
  const read = normalizeSpeechSettingsPatch(raw)
  return read ? { ...NO_CHOICES, ...read } : undefined
}

/** The settings with a patch applied: each member that it names replaces the one held. */
export function applySpeechSettingsPatch(
  settings: SpeechSettings | undefined,
  patch: Partial<SpeechSettings>,
): SpeechSettings {
  const before = settings ?? NO_CHOICES
  // Member by member, so that a member from an older version is not carried along.
  return {
    provider: patch.provider !== undefined ? patch.provider : before.provider,
    polish: patch.polish !== undefined ? patch.polish : before.polish,
    language: patch.language !== undefined ? patch.language : before.language,
    dictionary: patch.dictionary !== undefined ? patch.dictionary : before.dictionary,
  }
}

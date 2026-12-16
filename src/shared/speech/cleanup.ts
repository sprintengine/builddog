// BuildDog's own tidying of dictated text, applied to what a speech provider
// answers unless the provider says that it already cleaned the text. The rules
// are few and deliberately cautious, because a wrong rewrite is worse than a
// missed one: the person reads what they said back in their draft, and a
// changed meaning is much harder to spot than a stray "um".
//
// - Hesitation sounds (uh, um, er, erm, hmm, mm) are taken out when they stand
//   as words of their own. "um" and "er" are real words in other languages
//   (German "um" and "er", Portuguese "um"), so those two are taken out only
//   when the language is English or not known. A sound right after a number is
//   kept, since it may be a unit ("5 mm", "3 um"). A sound written in capitals
//   is kept, since it may be an abbreviation ("ER").
// - A small word said twice in a row ("the the", "I I") is said once. Only
//   words that are almost never doubled on purpose are on the list, so "that
//   that", "had had", "no no" and "very very" stay.
// - A few spoken forms of code become text: "dash dash dry run" is
//   `--dry-run`, and "max underscore retries" is `max_retries`.
// - Spacing is fixed: one space between words, none before a comma or a full
//   stop, and no comma left dangling where a sound was taken out.
//
// The person's dictionary is applied after these rules, and also when the
// provider cleaned the text itself: each misspelling it lists is replaced by
// its term, matched on whole words and in any case.
//
// None of the rules adds a word, takes out a number, or takes out a negation.
// Pure, with no Node APIs, so that every process and the phone can share it.

import type { SpeechDictionaryEntry } from '../../../packages/studio-protocol/src/speech'

/** What the cleanup needs to know about a recording. */
export type SpeechCleanupOptions = {
  /** The language that was spoken, as a BCP 47 tag; absent when it is not known. */
  language?: string | null
}

type Token = { kind: 'word' | 'space' | 'mark'; text: string }

// A word is letters and digits, with an apostrophe inside ("don't", "it’s").
const TOKEN_RE = /(\s+)|([\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*)|([^\s\p{L}\p{N}])/gu

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(TOKEN_RE)) {
    if (match[1] !== undefined) tokens.push({ kind: 'space', text: match[1] })
    else if (match[2] !== undefined) tokens.push({ kind: 'word', text: match[2] })
    else tokens.push({ kind: 'mark', text: match[0] })
  }
  return tokens
}

const join = (tokens: readonly Token[]): string => tokens.map((token) => token.text).join('')

// Sounds that no language that BuildDog knows of uses as a word.
const HESITATIONS_ANYWHERE = /^(?:u+h+|u+h+m+|u+m{2,}|h+m+|m{2,}|e+r+m+)$/u
// Sounds that are words in other languages: taken out only in English.
const HESITATIONS_IN_ENGLISH = /^(?:um|er)$/u

function isEnglishOrUnknown(language: string | null | undefined): boolean {
  return !language || /^en(?:-|$)/iu.test(language)
}

const isNumber = (token: Token | undefined) => token?.kind === 'word' && /^\p{N}/u.test(token.text)
const isCapitals = (word: string) => word.length >= 2 && word === word.toUpperCase() && word !== word.toLowerCase()
const SENTENCE_END = new Set(['.', '!', '?'])

/** The index of the nearest token before `index` that is not a space, or -1. */
function previousSolid(tokens: readonly Token[], index: number): number {
  for (let at = index - 1; at >= 0; at -= 1) if (tokens[at]!.kind !== 'space') return at
  return -1
}

/** The index of the nearest token after `index` that is not a space, or -1. */
function nextSolid(tokens: readonly Token[], index: number): number {
  for (let at = index + 1; at < tokens.length; at += 1) if (tokens[at]!.kind !== 'space') return at
  return -1
}

/** Whether the token at `index` begins the text, a line or a sentence. */
function startsSentence(tokens: readonly Token[], index: number): boolean {
  const before = previousSolid(tokens, index)
  if (before === -1) return true
  for (let at = before + 1; at < index; at += 1) if (tokens[at]!.text.includes('\n')) return true
  const token = tokens[before]!
  return token.kind === 'mark' && SENTENCE_END.has(token.text)
}

/** Take out the hesitation sounds, with the comma that set one off. */
export function removeHesitations(text: string, options: SpeechCleanupOptions = {}): string {
  const english = isEnglishOrUnknown(options.language)
  const tokens = tokenize(text)
  let capitalizeNext = false
  const out: Token[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (token.kind !== 'word') {
      out.push(token)
      continue
    }
    const lower = token.text.toLowerCase()
    const hesitation = HESITATIONS_ANYWHERE.test(lower) || (english && HESITATIONS_IN_ENGLISH.test(lower))
    const before = previousSolid(tokens, index)
    if (!hesitation || isCapitals(token.text) || isNumber(tokens[before])) {
      if (capitalizeNext && /^\p{Ll}/u.test(token.text))
        out.push({ ...token, text: token.text[0]!.toUpperCase() + token.text.slice(1) })
      else out.push(token)
      capitalizeNext = false
      continue
    }
    // The sound began a sentence with a capital: the word after it begins it now.
    if (startsSentence(tokens, index) && /^\p{Lu}/u.test(token.text)) capitalizeNext = true
    // A comma after the sound goes with it when the sound began the sentence
    // or came straight after another comma ("So, um, the" is "So, the").
    const after = nextSolid(tokens, index)
    const commaAfter = after !== -1 && tokens[after]!.text === ','
    if (commaAfter && (startsSentence(tokens, index) || tokens[before]!.text === ',')) index = after
  }
  return fixSpacing(join(out))
}

// Small words that are almost never said twice on purpose. "that", "had",
// "is", "no", "very" and every number are left off, since "I know that that
// works", "it had had", "what it is is", "no no" and "four four two" are real.
const STUTTER_WORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'for',
  'i',
  'in',
  'it',
  'my',
  'of',
  'on',
  'our',
  'the',
  'this',
  'to',
  'we',
  'with',
])

/** Say a small word once where it was said twice or more in a row ("the the" is "the"). */
export function collapseStutters(text: string): string {
  const tokens = tokenize(text)
  const out: Token[] = []
  for (const token of tokens) {
    if (token.kind === 'word' && STUTTER_WORDS.has(token.text.toLowerCase())) {
      const space = out[out.length - 1]
      const word = out[out.length - 2]
      if (
        space?.kind === 'space' &&
        !space.text.includes('\n') &&
        word?.kind === 'word' &&
        word.text.toLowerCase() === token.text.toLowerCase()
      ) {
        continue
      }
    }
    // A space after a dropped repeat would double up with the one before it.
    if (token.kind === 'space' && out[out.length - 1]?.kind === 'space') continue
    out.push(token)
  }
  return join(out)
}

// Words that end a flag's name when it is spoken: "dash dash verbose and
// then" is `--verbose and then`.
const FLAG_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'flag',
  'for',
  'if',
  'in',
  'is',
  'it',
  'now',
  'of',
  'on',
  'option',
  'or',
  'please',
  'so',
  'that',
  'the',
  'then',
  'this',
  'to',
  'when',
  'with',
])
/** The most words that a spoken flag's name is joined from; a longer run takes only its first word. */
const FLAG_MAX_WORDS = 3

// "to underscore the point" is the verb: no join after these words or before these.
const UNDERSCORE_VERB_BEFORE = new Set([
  'also',
  'and',
  'can',
  'could',
  'did',
  'do',
  'does',
  'he',
  'i',
  'just',
  'may',
  'might',
  'must',
  'really',
  'she',
  'should',
  'they',
  'to',
  'we',
  'will',
  'would',
  'you',
])
const UNDERSCORE_VERB_AFTER = new Set([
  'a',
  'an',
  'her',
  'his',
  'how',
  'it',
  'its',
  'my',
  'our',
  'that',
  'the',
  'their',
  'them',
  'these',
  'this',
  'those',
  'what',
  'why',
  'your',
])

const isWordLike = (token: Token | undefined): token is Token => token?.kind === 'word'
const isPlainWord = (token: Token | undefined) => isWordLike(token) && /^[\p{L}\p{N}]+$/u.test(token.text)

/** Turn the spoken forms of a flag and an identifier into text: `--dry-run`, `max_retries`. */
export function applySpokenCode(text: string): string {
  const tokens = tokenize(text)
  // The words of the text with the single spaces between them: a spoken form
  // never reaches across punctuation or a line break.
  const out: Token[] = []
  let index = 0
  const wordAt = (at: number): Token | undefined => (isWordLike(tokens[at]) ? tokens[at] : undefined)
  const singleSpaceAt = (at: number) => tokens[at]?.kind === 'space' && tokens[at]!.text === ' '
  while (index < tokens.length) {
    const token = tokens[index]!
    // "dash dash <name>": the name is the words up to a stop word, punctuation or the end.
    if (
      token.kind === 'word' &&
      token.text.toLowerCase() === 'dash' &&
      singleSpaceAt(index + 1) &&
      wordAt(index + 2)?.text.toLowerCase() === 'dash' &&
      singleSpaceAt(index + 3) &&
      isPlainWord(tokens[index + 4]) &&
      !FLAG_STOP_WORDS.has(tokens[index + 4]!.text.toLowerCase()) &&
      tokens[index + 4]!.text.toLowerCase() !== 'dash'
    ) {
      // Each word of the name and where it is. A spoken "dash" between two
      // words of the name is only the hyphen that joins them.
      const words: Array<{ text: string; at: number }> = []
      let at = index + 4
      while (isPlainWord(tokens[at])) {
        const lower = tokens[at]!.text.toLowerCase()
        if (FLAG_STOP_WORDS.has(lower)) break
        if (lower === 'dash') {
          // The word after a spoken hyphen is part of the name, whatever it is.
          const next = tokens[at + 2]
          if (!singleSpaceAt(at + 1) || !isPlainWord(next) || next!.text.toLowerCase() === 'dash') break
          words.push({ text: next!.text.toLowerCase(), at: at + 2 })
          if (!singleSpaceAt(at + 3)) break
          at += 4
          continue
        }
        words.push({ text: lower, at })
        if (!singleSpaceAt(at + 1)) break
        at += 2
      }
      const taken = words.length <= FLAG_MAX_WORDS ? words : words.slice(0, 1)
      out.push({ kind: 'word', text: `--${taken.map((word) => word.text).join('-')}` })
      index = taken[taken.length - 1]!.at + 1
      continue
    }
    // "<word> underscore <word>", as many times as it is said: `a_b_c`.
    if (
      isPlainWord(token) &&
      singleSpaceAt(index + 1) &&
      wordAt(index + 2)?.text.toLowerCase() === 'underscore' &&
      singleSpaceAt(index + 3) &&
      isPlainWord(tokens[index + 4]) &&
      !UNDERSCORE_VERB_BEFORE.has(token.text.toLowerCase()) &&
      !UNDERSCORE_VERB_AFTER.has(tokens[index + 4]!.text.toLowerCase())
    ) {
      let joined = token.text
      let at = index
      while (
        singleSpaceAt(at + 1) &&
        wordAt(at + 2)?.text.toLowerCase() === 'underscore' &&
        singleSpaceAt(at + 3) &&
        isPlainWord(tokens[at + 4]) &&
        !UNDERSCORE_VERB_AFTER.has(tokens[at + 4]!.text.toLowerCase())
      ) {
        joined += `_${tokens[at + 4]!.text}`
        at += 4
      }
      out.push({ kind: 'word', text: joined })
      index = at + 1
      continue
    }
    out.push(token)
    index += 1
  }
  return join(out)
}

/**
 * One space between words, none before a comma or a stop, no comma left
 * before a stop or at the start, and nothing around the whole. Line breaks are
 * kept, without the spaces beside them.
 */
export function fixSpacing(text: string): string {
  return text
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/ *\n */gu, '\n')
    .replace(/ +([,.!?;:])/gu, '$1')
    .replace(/,(?:\s*,)+/gu, ',')
    .replace(/,\s*([.!?])/gu, '$1')
    .replace(/^[\s,]+/u, '')
    .replace(/(^|\n)[ ,]+/gu, '$1')
    .trim()
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * Replace each misspelling in the person's dictionary with its term, matched
 * on whole words and in any case. Longer misspellings are tried first, and a
 * replaced term is not looked at again, so one entry never rewrites another's
 * result.
 */
export function applySpeechDictionary(text: string, entries: readonly SpeechDictionaryEntry[]): string {
  const termOf = new Map<string, string>()
  for (const entry of entries)
    for (const misspelling of entry.misspellings) {
      const key = misspelling.trim().toLowerCase()
      if (key && !termOf.has(key)) termOf.set(key, entry.term)
    }
  if (termOf.size === 0) return text
  const alternatives = [...termOf.keys()]
    .sort((a, b) => b.length - a.length)
    .map((misspelling) => escape(misspelling).replace(/\s+/gu, '\\s+'))
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
  return text.replace(pattern, (found) => termOf.get(found.toLowerCase().replace(/\s+/gu, ' ')) ?? found)
}

/** The terms of the person's dictionary, as a provider is handed them (`vocabulary`). */
export function speechVocabulary(entries: readonly SpeechDictionaryEntry[]): string[] {
  const seen = new Set<string>()
  const terms: string[] = []
  for (const entry of entries) {
    const term = entry.term.trim()
    if (term && !seen.has(term)) {
      seen.add(term)
      terms.push(term)
    }
  }
  return terms
}

/** Every rule but the dictionary, in order: what BuildDog does to a provider's text unless it is `cleaned`. */
export function cleanTranscript(text: string, options: SpeechCleanupOptions = {}): string {
  return fixSpacing(applySpokenCode(collapseStutters(removeHesitations(text, options))))
}

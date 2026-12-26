// How every search box in the app reads what a person typed, so that a search
// behaves the same in the palette, in what was said in chats, in Settings and
// on the phone. A person remembers words, not the order they were in: "login
// fix" has to find "Fix the login page".
//
// - The words are split on spaces, and each one has to be found, in any order.
// - Double quotes keep a phrase together; one still open runs to the end.
// - Capitals, accents and apostrophes do not matter: "cafe" finds "Café" and
//   "dont" finds "don't".
//
// Pure, with no Unicode property escapes, which the phone's engine may lack.

export type TextSearch = {
  /** The words as typed, folded, one space between them: found whole, they rank first. */
  phrase: string
  /** Each word or quoted phrase, folded, once. Empty when nothing was typed. */
  words: readonly string[]
}

/** A run of the text, by its place in the text as it is written. */
export type TextRange = { start: number; end: number }

const WORD = /["“”]([^"“”]*)["“”]?|\S+/g
const APOSTROPHES = /['’‘ʼ]/g
// The accents of the Latin, Greek and Cyrillic letters, once split from them.
// Other scripts' marks tell words apart, so they stay.
const ACCENTS = /[\u0300-\u036f]/g
const isMark = (code: number): boolean => (code >= 0x300 && code <= 0x36f) || code === 0x3099 || code === 0x309a

/** True for a letter that lower-casing alone folds, or a line break or tab, which becomes a space. */
const isPlainCode = (code: number): boolean =>
  (code >= 0x20 && code <= 0x7e && code !== 0x27) || code === 0x0a || code === 0x09 || code === 0x0d

/** True for a text made of those alone, which folds with every letter where it was: nearly every title and command. */
function isPlain(text: string): boolean {
  for (let at = 0; at < text.length; at++) {
    if (!isPlainCode(text.charCodeAt(at))) return false
  }
  return true
}
const foldPlain = (text: string): string => text.toLowerCase().replace(/[\t\n\r]/g, ' ')

/**
 * The text as searches compare it: lower case, no accents, no apostrophes, any
 * white space a space. The index of what was said in chats holds messages
 * folded by it (`server/db/chat-search.ts`), so a change here needs a
 * migration that makes that index again.
 */
export function foldForSearch(text: string): string {
  if (isPlain(text)) return foldPlain(text)
  return (
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(ACCENTS, '')
      .normalize('NFC')
      .replace(APOSTROPHES, '')
      // Lower case writes a sigma at the end of a word its own way.
      .replace(/ς/g, 'σ')
      .replace(/\s/g, ' ')
  )
}

let lastTyped: string | null = null
let lastRead: TextSearch = { phrase: '', words: [] }

/** What was typed, read once: a list asks for the same words again for every row. */
export function readSearch(typed: string): TextSearch {
  if (typed === lastTyped) return lastRead
  const words = [...typed.matchAll(WORD)]
    .map((found) =>
      foldForSearch(found[1] ?? found[0])
        .replace(/ +/g, ' ')
        .trim(),
    )
    .filter(Boolean)
  lastTyped = typed
  lastRead = { phrase: words.join(' '), words: [...new Set(words)] }
  return lastRead
}

/** Whether every word is somewhere in the text. True of any text when nothing was typed. */
export function holdsEveryWord(text: string, typed: string): boolean {
  return everyWordIn([text], typed)
}

/** Whether every word is in one of a row's fields, not necessarily the same one. */
export function everyWordIn(fields: readonly (string | null | undefined)[], typed: string): boolean {
  const { words } = readSearch(typed)
  if (words.length === 0) return true
  const folded = fields.flatMap((field) => (field ? [foldForSearch(field)] : []))
  return words.every((word) => folded.some((field) => field.includes(word)))
}

/** Whether the words are in the text exactly as they were typed, side by side. */
export function holdsPhrase(text: string, typed: string): boolean {
  return foldForSearch(text).includes(readSearch(typed).phrase)
}

// Letters folded one at a time below, which a message in another script repeats by the thousand.
const letters = new Map<string, string>()
const MOST_LETTERS = 4096

function foldLetter(letter: string): string {
  let folded = letters.get(letter)
  if (folded === undefined) {
    if (letters.size >= MOST_LETTERS) letters.clear()
    letters.set(letter, (folded = foldForSearch(letter)))
  }
  return folded
}

/** The folded text, and the way back from a run of it to the text as it is written. */
function foldWithPlaces(text: string): { folded: string; range: (at: number, length: number) => TextRange } {
  if (isPlain(text)) return { folded: foldPlain(text), range: (at, length) => ({ start: at, end: at + length }) }
  let folded = ''
  // The text in pieces, each by where it begins, folded and as written: a run
  // of plain letters, each where it was, or one other letter.
  const pieces: Array<{ at: number; start: number; end: number; plain: boolean }> = []
  for (let at = 0; at < text.length;) {
    let end = at
    while (end < text.length && isPlainCode(text.charCodeAt(end))) end++
    // A letter with the marks written after it is one letter.
    if (end > at && end < text.length && isMark(text.charCodeAt(end))) end--
    const plain = end > at
    if (!plain) {
      end = at + (text.codePointAt(at)! > 0xffff ? 2 : 1)
      while (end < text.length && isMark(text.charCodeAt(end))) end++
    }
    const piece = plain ? foldPlain(text.slice(at, end)) : foldLetter(text.slice(at, end))
    if (piece) pieces.push({ at: folded.length, start: at, end, plain })
    folded += piece
    at = end
  }
  const pieceAt = (at: number) => {
    let low = 0
    let high = pieces.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (pieces[middle]!.at <= at) low = middle
      else high = middle - 1
    }
    return pieces[low]!
  }
  return {
    folded,
    range: (at, length) => {
      const first = pieceAt(at)
      const last = pieceAt(at + length - 1)
      return {
        start: first.plain ? first.start + at - first.at : first.start,
        end: last.plain ? last.start + at + length - last.at : last.end,
      }
    },
  }
}

/**
 * Every run of the text that is what was typed, in order and never
 * overlapping, for marking. Where the whole phrase is there it is marked
 * alone; otherwise each of the words is.
 */
export function searchRanges(text: string, typed: string): TextRange[] {
  const { phrase, words } = readSearch(typed)
  if (words.length === 0) return []
  const { folded, range } = foldWithPlaces(text)
  const found: TextRange[] = []
  for (const word of folded.includes(phrase) ? [phrase] : words)
    for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + word.length))
      found.push(range(at, word.length))
  return merge(found)
}

/**
 * Where a text answers what was typed: the phrase, when it is there whole,
 * else the first place of each word, in the order of the text. Null when a
 * word is missing.
 */
export function firstMatches(text: string, typed: string): TextRange[] | null {
  const { phrase, words } = readSearch(typed)
  if (words.length === 0) return null
  const { folded, range } = foldWithPlaces(text)
  const whole = folded.indexOf(phrase)
  if (whole !== -1) return [range(whole, phrase.length)]
  const found: TextRange[] = []
  for (const word of words) {
    const at = folded.indexOf(word)
    if (at === -1) return null
    found.push(range(at, word.length))
  }
  return merge(found)
}

function merge(ranges: TextRange[]): TextRange[] {
  const merged: TextRange[] = []
  for (const next of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1]
    if (last && next.start < last.end) last.end = Math.max(last.end, next.end)
    else merged.push({ ...next })
  }
  return merged
}

/** How much of a message a snippet keeps before the first match, after it, and around each word further on. */
const SNIPPET_BEFORE = 80
const SNIPPET_AFTER = 100
const SNIPPET_AROUND = 30

/**
 * The part of a message that says why it was found: the text around its first
 * match, then a few words around each of the others that lie further on, with
 * an ellipsis for what is left out. Every word searched for is in it, so a
 * reader of the snippet alone can still mark each. Null when a word is missing.
 */
export function searchSnippet(text: string, typed: string): string | null {
  const matches = firstMatches(text, typed)
  if (!matches) return null
  const [first, ...others] = matches as [TextRange, ...TextRange[]]
  const pieces = [{ start: Math.max(0, first.start - SNIPPET_BEFORE), end: first.end + SNIPPET_AFTER }]
  for (const match of others) {
    const last = pieces[pieces.length - 1]!
    if (match.end <= last.end) continue
    if (match.start - SNIPPET_AROUND <= last.end) last.end = match.end + SNIPPET_AROUND
    else pieces.push({ start: match.start - SNIPPET_AROUND, end: match.end + SNIPPET_AROUND })
  }
  const shown = pieces.map((piece) => text.slice(piece.start, piece.end)).join(' … ')
  return `${pieces[0]!.start > 0 ? '…' : ''}${shown}${pieces[pieces.length - 1]!.end < text.length ? '…' : ''}`
}

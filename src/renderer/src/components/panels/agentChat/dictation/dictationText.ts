import { STUDIO_SPEECH_CONTEXT_MAX_CHARS } from '../../../../../../../packages/studio-protocol/src/speech'

// Where dictated text goes in a draft that the person kept editing.
//
// Dictation remembers where the caret was when the recording started. While
// the person records and while the recording is turned into text, they may
// type, paste, mention a file or delete, anywhere in the draft. Each change is
// folded into the remembered place as it happens (`mapOffsetThroughEdit`), so
// the text lands where they were when they started to speak, and nothing that
// they did meanwhile is lost or split.

/**
 * Where `offset`, a place in `before`, is in `after`, an edit of it. The edit
 * is read as one span of `before` replaced by one span of `after`: the
 * longest common start and the longest common end of the two. A place before
 * the span stays, a place after it moves by what the span grew or shrank, and
 * a place inside a span that was replaced moves to the end of what replaced
 * it. Text typed at the place itself goes after it: the words spoken first
 * come first.
 */
export function mapOffsetThroughEdit(before: string, after: string, offset: number): number {
  const at = Math.max(0, Math.min(offset, before.length))
  if (before === after) return at
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start += 1
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore -= 1
    endAfter -= 1
  }
  if (at <= start) return at
  if (at >= endBefore) return at + (endAfter - endBefore)
  return endAfter
}

// No space is put between dictated words and an opening bracket or quote
// before them, nor between them and a closing bracket, a closing quote or
// punctuation after them. A straight quote can open or close, so it is spaced
// off like a word.
const OPENS = /[([{“‘]$/u
const CLOSES = /^[)\]}”’.,;:!?]/u

/**
 * The draft with `dictated` put at `offset`, spaced off the words around it,
 * and where the caret goes after it. Empty or blank text changes nothing.
 */
export function insertDictatedText(
  draft: string,
  offset: number,
  dictated: string,
): { text: string; caret: number; inserted: boolean } {
  const at = Math.max(0, Math.min(offset, draft.length))
  const words = dictated.trim()
  if (!words) return { text: draft, caret: at, inserted: false }
  const before = draft.slice(0, at)
  const after = draft.slice(at)
  const lead = before.length > 0 && !/\s$/u.test(before) && !OPENS.test(before) && !CLOSES.test(words) ? ' ' : ''
  const trail = after.length > 0 && !/^\s/u.test(after) && !CLOSES.test(after) ? ' ' : ''
  const middle = `${lead}${words}${trail}`
  return { text: `${before}${middle}${after}`, caret: before.length + middle.length, inserted: true }
}

/** Whether a UTF-16 code unit is the first or the second half of a surrogate pair. */
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

/**
 * The draft around a place, for a provider's polish: at most
 * `STUDIO_SPEECH_CONTEXT_MAX_CHARS` on each side, never cutting a character
 * that takes two code units in half.
 */
export function dictationContext(
  draft: string,
  offset: number,
  max: number = STUDIO_SPEECH_CONTEXT_MAX_CHARS,
): { before: string; after: string } {
  const at = Math.max(0, Math.min(offset, draft.length))
  let before = draft.slice(Math.max(0, at - max), at)
  if (before.length > 0 && isLowSurrogate(before.charCodeAt(0)) && at - max > 0) before = before.slice(1)
  let after = draft.slice(at, at + max)
  if (after.length > 0 && isHighSurrogate(after.charCodeAt(after.length - 1)) && at + max < draft.length)
    after = after.slice(0, -1)
  return { before, after }
}

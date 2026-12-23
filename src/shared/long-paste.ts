// A long paste (a log, a data file) goes with the message as a text file, so
// the box stays readable and the agent opens only what it needs of it.

/** The size, as UTF-8, from which a paste is a file. */
export const LONG_PASTE_BYTES = 32 * 1024

/** The file's name, in a card and on disk, where the agent reads it. */
export const PASTED_TEXT_NAME = 'pasted-text.txt'

export function isLongPaste(text: string): boolean {
  // One UTF-16 unit is at most three bytes, so most pastes need no count.
  if (text.length * 3 < LONG_PASTE_BYTES) return false
  return text.length >= LONG_PASTE_BYTES || new TextEncoder().encode(text).length >= LONG_PASTE_BYTES
}

/**
 * The long paste that one edit of a field put in, for a field that says only
 * its words before and after (the phone's), and the words without it. Null
 * for any other edit.
 */
export function longPasteIn(before: string, after: string): { pasted: string; rest: string } | null {
  if (after.length <= before.length) return null
  const most = before.length
  let head = 0
  while (head < most && before[head] === after[head]) head++
  let tail = 0
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const pasted = after.slice(head, after.length - tail)
  return isLongPaste(pasted) ? { pasted, rest: after.slice(0, head) + after.slice(after.length - tail) } : null
}

// A quote's comment box opens under selected words and takes neither the
// keyboard nor the selection, so that copying them still works. The first
// character that is typed goes into it all the same. This says which keys are
// the box's while the keyboard is elsewhere: in the chat, in a diff, and on a
// page in the browser pane, whose guest script asks it as well.

/** What a key does to a box that does not have the keyboard: writes in it, quotes without a comment, or closes it. */
export type QuoteKey = { text: string } | 'quote' | 'close'

// not-copy: a selector that code matches elements against, which no person reads.
const WRITES = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
// not-copy: a selector that code matches elements against, which no person reads.
const ANSWERS_ENTER = 'a[href], button, summary, [role="button"], [role="link"]'
// not-copy: a selector that code matches elements against, which no person reads.
const OVER = '[role="menu"], [role="listbox"], [role="dialog"], dialog'

type Pressed = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'getModifierState'>

/**
 * `target` is what has the keyboard. Null for a key that is not the box's: a
 * chord such as ⌘C, an arrow that extends the selection, the space bar, which
 * scrolls, and whatever is pressed in a field or a menu.
 */
export function quoteKeyOf(event: Pressed, target: Element | null, mac: boolean): QuoteKey | null {
  if (target?.closest(WRITES) || target?.closest(OVER)) return null
  const { key } = event
  // A character that needs a modifier to be typed: AltGr elsewhere, Option on a Mac.
  const typesWithAlt = mac ? !event.ctrlKey : event.getModifierState('AltGraph')
  if (event.metaKey || ((event.ctrlKey || event.altKey) && !typesWithAlt)) return null
  if (key === 'Escape') return 'close'
  if (key === 'Enter') return event.shiftKey || event.altKey || target?.closest(ANSWERS_ENTER) ? null : 'quote'
  // A dead key, or one that an input method takes: the box gets the keyboard, and what follows is written in it.
  if (key === 'Dead' || key === 'Process') return { text: '' }
  return key !== ' ' && [...key].length === 1 ? { text: key } : null
}

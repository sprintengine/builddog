// A Mac's keys for moving through a line, in a shell's own words. A shell reads
// none of ⌥←, ⌘← or ⌘⌫ as they come: the first arrives as a sequence that zsh
// prints as "[1;3D", and the others not at all. Terminal apps on a Mac send
// what the shell's line editor does understand, so the keys work here as they
// do in any text field.

type LineEditKey = Pick<KeyboardEvent, 'type' | 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>

const WITH_OPTION: Record<string, string> = {
  ArrowLeft: '\x1bb', // back a word
  ArrowRight: '\x1bf', // on a word
}
const WITH_COMMAND: Record<string, string> = {
  ArrowLeft: '\x01', // ^A, the start of the line
  ArrowRight: '\x05', // ^E, its end
  Backspace: '\x15', // ^U, what is before the cursor
}

/**
 * What a key press sends the shell instead of its own sequence, or null to
 * leave it alone. A program that fills the screen (vim, less) has keys of its
 * own, so nothing is sent for it.
 */
export function lineEditSequence(event: LineEditKey, on: { mac: boolean; fullScreen: boolean }): string | null {
  if (!on.mac || on.fullScreen || event.type !== 'keydown' || event.ctrlKey || event.shiftKey) return null
  if (event.altKey === event.metaKey) return null
  return (event.altKey ? WITH_OPTION : WITH_COMMAND)[event.key] ?? null
}

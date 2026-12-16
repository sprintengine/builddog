// A press of dictation's shortcut, as a short press or a hold.
//
// The window's command dispatcher runs `chat.dictate` on the keydown of its
// chord and says nothing of the keys after that. A short press toggles the
// recording; a press held past `DICTATION_HOLD_MS` records until the chord is
// let go. So the keys are watched here: which keys are down, whether the last
// keydown was the keyboard repeating a held key, and when each is let go.
//
// The chord counts as let go when any of its keys is, the modifiers included.
// On macOS a key pressed with Command down sends no keyup of its own, so the
// Command key's release is the only one that arrives.
//
// The command reads the press a moment after it runs (`readShortcutPress`),
// once every keydown listener has seen the key, whichever order they run in.
// A press from the palette or a menu has no chord held for it, or one that is
// let go at once, and reads as a short press.

/** Held longer than this, the shortcut records until it is let go. */
export const DICTATION_HOLD_MS = 350

/** A key that went down this long before the command read it is not the command's. */
const SAME_PRESS_MS = 250

const MODIFIERS = /^(Meta|Control|Alt|Shift|OS)(Left|Right)?$/u

type KeyWatch = {
  last: { code: string; repeat: boolean; at: number } | null
  held: Set<string>
  waiting: Set<{ codes: ReadonlySet<string>; callback: () => void }>
}

let watch: KeyWatch | null = null

function letGo(code: string | null): void {
  if (!watch) return
  if (code === null) watch.held.clear()
  else {
    watch.held.delete(code)
    // Command let go on macOS: the keys pressed with it sent no keyup.
    if (code.startsWith('Meta')) for (const held of [...watch.held]) if (!MODIFIERS.test(held)) watch.held.delete(held)
  }
  for (const waiter of [...watch.waiting]) {
    if (code !== null && !waiter.codes.has(code)) continue
    watch.waiting.delete(waiter)
    waiter.callback()
  }
}

/** Watch the window's keys from now on; once per page. */
export function watchDictationKeys(target: Pick<Window, 'addEventListener'> = window): void {
  if (watch) return
  watch = { last: null, held: new Set(), waiting: new Set() }
  target.addEventListener(
    'keydown',
    (event) => {
      if (!watch || !event.code) return
      watch.last = { code: event.code, repeat: event.repeat, at: performance.now() }
      watch.held.add(event.code)
    },
    true,
  )
  target.addEventListener('keyup', (event) => letGo(event.code || null), true)
  // A key let go while another app has the focus never reaches the window.
  target.addEventListener('blur', () => letGo(null))
}

/** The keys held for a press: the chord that ran the command, or none. */
export type ShortcutPress = { codes: ReadonlySet<string>; repeat: boolean }

/**
 * The chord that ran the command, if it is still held: every key that is
 * down, and whether this was the keyboard repeating it rather than a press.
 */
export function readShortcutPress(): ShortcutPress {
  const last = watch?.last
  if (!watch || !last || !watch.held.has(last.code) || performance.now() - last.at > SAME_PRESS_MS)
    return { codes: new Set(), repeat: false }
  return { codes: new Set(watch.held), repeat: last.repeat }
}

/** Call `callback` once any of the keys `codes` is let go, or the window loses the focus. */
export function whenChordLetGo(codes: ReadonlySet<string>, callback: () => void): void {
  if (!watch || codes.size === 0 || ![...codes].some((code) => watch!.held.has(code))) return callback()
  watch.waiting.add({ codes, callback })
}

/** Forget every key watched, so that a test watches a target of its own. */
export function resetDictationKeysForTest(): void {
  watch = null
}

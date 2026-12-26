import { clientPlatform, clientSupports } from '../clientCapabilities'
import { normalizeKeybinding, parseKeybinding } from './keybindings'

// The default chords a browser tab keeps for itself (phase 9 spec, 4.2;
// decision R54). In a browser tab the browser sees a chord before the page:
// Primary+W closes the tab, Primary+N opens a window, Primary+1…9 and
// Ctrl+Tab switch tabs, Primary+, opens the browser's own preferences. A
// default on one of those would silently never fire, so a shell with no app
// menu of its own (a browser tab) swaps it for an Alt-based chord the browser
// leaves alone. These are defaults only: a person's own binding still wins,
// and the shortcut sheet and every label read the swapped chord.

// Written as a person reads a chord. The registry keeps its defaults in their
// canonical form ("primary+shift+]"), so the table is read through the same
// parser, and a chord is looked up by its canonical form too.
const SWAPS_AS_WRITTEN: Readonly<Record<string, string | null>> = {
  // The browser's own close-tab.
  'Primary+W': 'Alt+W',
  // The browser's own reopen-closed-tab.
  'Primary+Shift+T': 'Alt+Shift+T',
  // A new window, and a new private window.
  'Primary+N': 'Alt+N',
  'Primary+Shift+N': 'Alt+Shift+N',
  'Primary+,': 'Alt+,',
  // The chat step: Ctrl+Tab and ⌘⇧] are the browser's own tab step, and ⌘⌥→
  // its next tab on a Mac. They all become the one Alt chord.
  'Ctrl+Tab': 'Alt+Shift+]',
  'Primary+Shift+]': 'Alt+Shift+]',
  'Ctrl+Shift+Tab': 'Alt+Shift+[',
  'Primary+Shift+[': 'Alt+Shift+[',
  'Meta+Alt+ArrowRight': 'Alt+Shift+]',
  'Meta+Alt+ArrowLeft': 'Alt+Shift+[',
  // The tab step from a terminal on a Mac. In a browser tab the terminal
  // keeps ⌘⌥] and ⌘⌥[, the tab step's own keys, which the browser leaves alone.
  'Meta+Shift+]': null,
  'Meta+Shift+[': null,
  'Primary+`': 'Alt+`',
  'Primary+Shift+`': 'Alt+Shift+`',
  // A private window in one browser, where Star takes the Alt chord.
  'Primary+Shift+P': 'Alt+Shift+P',
  // A new browser tab; the pane's "+" is a click away.
  'Primary+T': null,
}

function canonical(chord: string): string {
  return normalizeKeybinding(chord) ?? chord
}

const SWAPS: ReadonlyMap<string, string | null> = new Map(
  Object.entries(SWAPS_AS_WRITTEN).map(([from, to]) => [canonical(from), to === null ? null : canonical(to)]),
)

/** The chords that the swap table takes away from a browser tab, in canonical form. */
export function browserSwappedChords(): readonly string[] {
  return [...SWAPS.keys()]
}

function swap(chord: string): string | null {
  const key = canonical(chord)
  const swapped = SWAPS.get(key)
  if (swapped !== undefined) return swapped
  const workspace = /^primary\+([1-9])$/u.exec(key)
  return workspace ? canonical(`Alt+${workspace[1]}`) : chord
}

/**
 * A default written with Meta is a Mac's alone: elsewhere that is the Windows
 * key, which the system keeps, and the shortcut lists would name a key that a
 * PC does not have. A platform that is not known yet drops nothing.
 */
function macOnly(chord: string): boolean {
  const parsed = parseKeybinding(chord)
  return parsed.ok && parsed.chord.strokes.some((stroke) => stroke.modifiers.includes('meta'))
}

/** A command's default chords as this shell can actually receive them. */
export function defaultKeybindingsHere(
  defaults: readonly string[],
  browserTab: boolean = !clientSupports('app-menu'),
  platform: string = clientPlatform(),
): readonly string[] {
  const here = platform === '' || platform === 'darwin' ? defaults : defaults.filter((chord) => !macOnly(chord))
  if (!browserTab) return here
  const swapped: string[] = []
  for (const chord of here) {
    const next = swap(chord)
    if (next !== null && !swapped.includes(next)) swapped.push(next)
  }
  return swapped
}

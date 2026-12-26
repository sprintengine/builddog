import { expect, test } from 'vitest'

import { browserSwappedChords, defaultKeybindingsHere } from './browserKeymap'
import { COMMAND_REGISTRY } from './commandRegistry'
import { normalizeKeybinding } from './keybindings'

const inBrowser = (commandId: string): readonly string[] => {
  const command = COMMAND_REGISTRY.find((entry) => entry.id === commandId)
  if (!command) throw new Error(`no command ${commandId}`)
  return defaultKeybindingsHere(command.defaultKeybindings ?? [], true)
}

test('a desktop window keeps every default', () => {
  expect(defaultKeybindingsHere(['Primary+W'], false)).toEqual(['Primary+W'])
})

test('a default that is a Mac’s alone is not offered on a PC', () => {
  const chords = ['Primary+Shift+]', 'Meta+Alt+ArrowRight']
  expect(defaultKeybindingsHere(chords, false, 'darwin')).toEqual(chords)
  expect(defaultKeybindingsHere(chords, false, 'linux')).toEqual(['Primary+Shift+]'])
  expect(defaultKeybindingsHere(['Meta+N'], false, 'win32')).toEqual([])
  expect(defaultKeybindingsHere(['Meta+N'], true, 'linux')).toEqual([])
})

test('a browser tab gets the chords the browser leaves alone', () => {
  expect(defaultKeybindingsHere(['Primary+W'], true)).toEqual(['alt+w'])
  expect(defaultKeybindingsHere(['Primary+N'], true)).toEqual(['alt+n'])
  expect(defaultKeybindingsHere(['Primary+3'], true)).toEqual(['alt+3'])
  expect(defaultKeybindingsHere(['Primary+Shift+]', 'Ctrl+Tab', 'Primary+`'], true)).toEqual(['alt+shift+]', 'alt+`'])
  // The terminal's tab step on a Mac: the tab step's own keys serve there.
  expect(defaultKeybindingsHere(['Meta+Shift+]'], true)).toEqual([])
  // A new browser tab: the pane's "+" has no chord there.
  expect(defaultKeybindingsHere(['Primary+T'], true)).toEqual([])
  // A chord a focused page can take is left as it is.
  expect(defaultKeybindingsHere(['Primary+Shift+M'], true)).toEqual(['Primary+Shift+M'])
})

// The registry keeps its defaults in canonical form ("primary+w"), so these go
// through the registry itself, as the dispatcher and the Shortcuts tab do.
test('the registry defaults are swapped in a browser tab', () => {
  expect(inBrowser('layout.tab.close')).toEqual(['alt+w'])
  expect(inBrowser('layout.tab.reopen')).toEqual(['alt+shift+t'])
  expect(inBrowser('chat.new')).toEqual(['alt+n', 'primary+shift+o'])
  expect(inBrowser('chat.newWithoutWorktree')).toEqual(['alt+shift+n'])
  expect(inBrowser('app.settings.open')).toEqual(['alt+,'])
  expect(inBrowser('workspace.switch.next')).toEqual(['alt+shift+]', 'alt+`'])
  expect(inBrowser('workspace.switch.previous')).toEqual(['alt+shift+[', 'alt+shift+`'])
  expect(inBrowser('workspace.switch.4')).toEqual(['alt+4'])
  expect(inBrowser('terminal.tab.next')).toEqual([])
  expect(inBrowser('pane.add')).toEqual([])
  // Star takes the chord that the palette gave up, and in a browser tab the Alt one.
  expect(inBrowser('chat.star')).toEqual(['alt+shift+p'])
  expect(inBrowser('commandPalette.open')).toEqual(['primary+k'])
})

// The chords that a browser takes before the page sees them: close, reopen and
// new tab, new window and new private window, and the steps between its tabs.
const BROWSER_OWN_CHORDS = [
  'Primary+W',
  'Primary+Shift+W',
  'Primary+T',
  'Primary+Shift+T',
  'Primary+N',
  'Primary+Shift+N',
  'Primary+Shift+P',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Primary+Shift+]',
  'Primary+Shift+[',
  'Meta+Alt+ArrowRight',
  'Meta+Alt+ArrowLeft',
  ...Array.from({ length: 9 }, (_, index) => `Primary+${index + 1}`),
].map((chord) => normalizeKeybinding(chord))

test('no default in a browser tab sits on a chord that the browser keeps for itself', () => {
  for (const command of COMMAND_REGISTRY) {
    for (const chord of defaultKeybindingsHere(command.defaultKeybindings ?? [], true))
      expect(BROWSER_OWN_CHORDS, `${command.id} keeps ${chord}`).not.toContain(normalizeKeybinding(chord))
  }
})

test('every chord that the swap table names is a default that some command has', () => {
  const defaults = new Set(COMMAND_REGISTRY.flatMap((command) => command.defaultKeybindings ?? []))
  for (const chord of browserSwappedChords()) expect(defaults, chord).toContain(chord)
})

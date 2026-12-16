import { afterEach, beforeEach, expect, test } from 'vitest'

import { readShortcutPress, resetDictationKeysForTest, watchDictationKeys, whenChordLetGo } from './dictationPress'

let target: EventTarget
const key = (type: 'keydown' | 'keyup', code: string, repeat = false) =>
  target.dispatchEvent(Object.assign(new Event(type), { code, repeat }))

beforeEach(() => {
  resetDictationKeysForTest()
  target = new EventTarget()
  watchDictationKeys(target as unknown as Window)
})
afterEach(() => resetDictationKeysForTest())

test('the chord held for the command is read, with every key down', () => {
  key('keydown', 'MetaLeft')
  key('keydown', 'ShiftLeft')
  key('keydown', 'KeyD')
  expect(readShortcutPress()).toEqual({ codes: new Set(['MetaLeft', 'ShiftLeft', 'KeyD']), repeat: false })
})

test('the keyboard repeating a held key is read as a repeat, not a new press', () => {
  key('keydown', 'KeyD')
  key('keydown', 'KeyD', true)
  expect(readShortcutPress().repeat).toBe(true)
})

test('a press with no key held (the palette) reads as none', () => {
  key('keydown', 'Enter')
  key('keyup', 'Enter')
  expect(readShortcutPress().codes.size).toBe(0)
})

test('letting go of any key of the chord is the release, as macOS sends only the Command key’s', () => {
  key('keydown', 'MetaLeft')
  key('keydown', 'KeyD')
  const press = readShortcutPress()
  let released = 0
  whenChordLetGo(press.codes, () => (released += 1))
  key('keyup', 'ShiftLeft')
  expect(released).toBe(0)
  key('keyup', 'MetaLeft')
  expect(released).toBe(1)
  // The D that macOS never let go of is forgotten with the Command key.
  key('keydown', 'KeyX')
  expect(readShortcutPress().codes).toEqual(new Set(['KeyX']))
})

test('the window losing the focus releases a held chord', () => {
  key('keydown', 'KeyD')
  let released = false
  whenChordLetGo(readShortcutPress().codes, () => (released = true))
  target.dispatchEvent(new Event('blur'))
  expect(released).toBe(true)
})

test('a chord already let go releases at once', () => {
  let released = false
  whenChordLetGo(new Set(['KeyD']), () => (released = true))
  expect(released).toBe(true)
})

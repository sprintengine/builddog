import { expect, test } from 'vitest'

import { lineEditSequence } from './terminalLineEditKeys'

const press = (key: string, held: Partial<Parameters<typeof lineEditSequence>[0]> = {}) => ({
  type: 'keydown',
  key,
  altKey: false,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  ...held,
})
const shell = { mac: true, fullScreen: false }

test('Option and the arrows move by a word, Command by the line, and Command+Backspace clears it', () => {
  expect(lineEditSequence(press('ArrowLeft', { altKey: true }), shell)).toBe('\x1bb')
  expect(lineEditSequence(press('ArrowRight', { altKey: true }), shell)).toBe('\x1bf')
  expect(lineEditSequence(press('ArrowLeft', { metaKey: true }), shell)).toBe('\x01')
  expect(lineEditSequence(press('ArrowRight', { metaKey: true }), shell)).toBe('\x05')
  expect(lineEditSequence(press('Backspace', { metaKey: true }), shell)).toBe('\x15')
})

test('plain keys, other chords, a full-screen program and other systems keep their own keys', () => {
  const back = press('ArrowLeft', { altKey: true })
  expect(lineEditSequence(press('ArrowLeft'), shell)).toBeNull()
  expect(lineEditSequence(press('Backspace', { altKey: true }), shell)).toBeNull()
  expect(lineEditSequence({ ...back, metaKey: true }, shell)).toBeNull()
  expect(lineEditSequence({ ...back, shiftKey: true }, shell)).toBeNull()
  expect(lineEditSequence({ ...back, type: 'keyup' }, shell)).toBeNull()
  expect(lineEditSequence(back, { ...shell, fullScreen: true })).toBeNull()
  expect(lineEditSequence(back, { ...shell, mac: false })).toBeNull()
})

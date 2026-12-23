import { expect, test, vi } from 'vitest'

import { COMPUTER_INPUT_MAX_TEXT, type ComputerInput } from '../../../../packages/studio-protocol/src/public'
import { computerInputSender, computerKey, pagePoint, queueInput, webAddress } from './computerInput'
import { fakePairedStudios } from './environmentStudio.double'

const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
const TARGET = { route: 'ssh:agents', name: 'agents' }
const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }

test('a point on the picture is given in the page’s own pixels, and never outside it', () => {
  const box = { left: 100, top: 50, width: 640, height: 400 }
  const page = { width: 1280, height: 800 }
  expect(pagePoint({ clientX: 420, clientY: 250 }, box, page)).toEqual({ x: 640, y: 400 })
  expect(pagePoint({ clientX: 0, clientY: 9_999 }, box, page)).toEqual({ x: 0, y: 799 })
})

test('a run of moves or wheel turns becomes one, and long text is cut to what one event carries', () => {
  const waiting: ComputerInput[] = []
  queueInput(waiting, { kind: 'pointer', type: 'move', x: 1, y: 1 })
  queueInput(waiting, { kind: 'pointer', type: 'move', x: 2, y: 2 })
  queueInput(waiting, { kind: 'pointer', type: 'down', x: 2, y: 2 })
  queueInput(waiting, { kind: 'wheel', x: 2, y: 2, dx: 0, dy: 10 })
  queueInput(waiting, { kind: 'wheel', x: 3, y: 3, dx: 1, dy: 5 })
  expect(waiting).toEqual([
    { kind: 'pointer', type: 'move', x: 2, y: 2 },
    { kind: 'pointer', type: 'down', x: 2, y: 2 },
    { kind: 'wheel', x: 3, y: 3, dx: 1, dy: 15 },
  ])
  const text: ComputerInput[] = []
  queueInput(text, { kind: 'text', text: 'x'.repeat(COMPUTER_INPUT_MAX_TEXT + 1) })
  expect(text.map((event) => (event.kind === 'text' ? event.text.length : 0))).toEqual([COMPUTER_INPUT_MAX_TEXT, 1])
})

test('keys go to the page with their modifiers; a paste and the app’s own shortcuts do not', () => {
  expect(computerKey('down', { key: 'A', code: 'KeyA', ...none, shiftKey: true }, true)).toEqual({
    kind: 'key',
    type: 'down',
    key: 'A',
    code: 'KeyA',
    modifiers: 8,
  })
  // Select all on a Mac is Control A on the agents' computer.
  expect(computerKey('down', { key: 'a', code: 'KeyA', ...none, metaKey: true }, true)).toMatchObject({ modifiers: 2 })
  expect(computerKey('down', { key: 'v', code: 'KeyV', ...none, metaKey: true }, true)).toBeNull()
  expect(computerKey('down', { key: 'k', code: 'KeyK', ...none, metaKey: true }, true)).toBeNull()
  expect(computerKey('down', { key: 'Dead', code: 'KeyE', ...none }, true)).toBeNull()
})

test('a character made with Option or AltGr is left to arrive as text', () => {
  const option = { key: '#', code: 'Digit3', ...none, altKey: true }
  expect(computerKey('down', option, true)).toBeNull()
  expect(computerKey('up', option, true)).toBeNull()
  const altGr = { key: '@', code: 'KeyQ', ...none, altKey: true, ctrlKey: true }
  expect(computerKey('down', altGr, false)).toBeNull()
  // Alt alone elsewhere is the page's own shortcut, and a named key makes no character.
  expect(computerKey('down', { key: 'f', code: 'KeyF', ...none, altKey: true }, false)).toMatchObject({ modifiers: 1 })
  expect(computerKey('down', { key: 'ArrowLeft', code: 'ArrowLeft', ...none, altKey: true }, true)).toMatchObject({
    modifiers: 1,
  })
})

test('an address is opened on the web and nowhere else', () => {
  expect(webAddress(' example.com/a ')).toBe('https://example.com/a')
  expect(webAddress('localhost:3000')).toBe('https://localhost:3000')
  expect(webAddress('http://example.com')).toBe('http://example.com')
  expect(webAddress('file:///etc/passwd')).toBeNull()
  expect(webAddress('two words')).toBeNull()
})

test('one request is out at a time, in order, and what waits after a refusal is dropped', async () => {
  let answer: () => void = () => undefined
  let refuse = false
  const studio = fakePairedStudios(api, {
    'computer.input': () =>
      new Promise((resolve, reject) => {
        answer = () => (refuse ? reject(new Error('Someone else has control.')) : resolve({}))
      }),
  })
  const refused = vi.fn()
  const sender = computerInputSender(TARGET, 'r-1', refused)
  const sent = () => studio.calls.map((call) => (call.params.events as ComputerInput[]).length)
  const key = (value: string): ComputerInput => ({ kind: 'key', type: 'down', key: value })
  sender.send(key('a'))
  await vi.waitFor(() => expect(sent()).toEqual([1]))
  sender.send(key('b'))
  sender.send(key('c'))
  expect(sent()).toEqual([1])
  answer()
  await vi.waitFor(() => expect(sent()).toEqual([1, 2]))
  sender.send(key('d'))
  refuse = true
  answer()
  await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce())
  expect(sent()).toEqual([1, 2])
})

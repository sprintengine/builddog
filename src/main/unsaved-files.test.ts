import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'

import {
  guardUnsavedFiles,
  mayCloseWindow,
  registerUnsavedFilesIpc,
  unsavedFiles,
  type LosesUnsavedFiles,
} from './unsaved-files'

let nextId = 1

function openWindow(options: { quitting?: boolean } = {}) {
  let report: (event: unknown, names: unknown) => void = () => undefined
  registerUnsavedFilesIpc({ on: ((_: string, listener: typeof report) => (report = listener)) as never })
  const contents = Object.assign(new EventEmitter(), { id: nextId++, reload: () => leave('reload') })
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    close: () => leave('close'),
  })
  const done: LosesUnsavedFiles[] = []
  const asked: Array<{ files: readonly string[]; loses: LosesUnsavedFiles }> = []
  let answer: (leave: boolean) => void = () => undefined
  /** What Electron does: the window's close, then the page's own refusal, which main may overrule. */
  function leave(how: 'close' | 'reload', keptOpen = false) {
    const event = (extra = {}) => ({
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
      ...extra,
    })
    if (how === 'close') {
      const close = event()
      win.emit('close', close)
      if (keptOpen) close.preventDefault()
      if (close.defaultPrevented) return
    }
    queueMicrotask(() => {
      const unload = event()
      if (unsavedFiles().length > 0) contents.emit('will-prevent-unload', unload)
      if (unsavedFiles().length > 0 && !unload.defaultPrevented) return
      done.push(how)
      if (how === 'close') win.emit('closed')
      else contents.emit('did-navigate')
    })
  }
  guardUnsavedFiles(win as never, {
    quitting: () => options.quitting ?? false,
    ask: (_win, files, loses) => {
      asked.push({ files, loses })
      return new Promise((resolve) => (answer = resolve))
    },
  })
  return {
    win: win as never,
    leave,
    done,
    asked,
    report: (names: unknown) => report({ sender: contents }, names),
    answer: async (value: boolean) => {
      answer(value)
      await settle()
    },
  }
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

test.each(['close', 'reload'] as const)('a %s with unsaved files asks, and happens only on yes', async (how) => {
  const win = openWindow()
  win.report(['/Users/dev/acme/a.ts'])
  win.leave(how)
  await settle()
  expect(win.asked).toEqual([{ files: ['a.ts'], loses: how }])
  await win.answer(false)
  expect(win.done).toEqual([])
  win.leave(how)
  await settle()
  await win.answer(true)
  expect(win.done).toEqual([how])
  expect(win.asked).toHaveLength(2)
  expect(unsavedFiles()).toEqual([])
})

test('a reload after a close that something else held back is asked about as a reload', async () => {
  const win = openWindow()
  win.report(['a.ts'])
  win.leave('close', true)
  await settle()
  win.leave('reload')
  await settle()
  expect(win.asked).toEqual([{ files: ['a.ts'], loses: 'reload' }])
  await win.answer(true)
})

test('a window asked about before its close begins is not asked about again as it closes', async () => {
  const win = openWindow()
  expect(await mayCloseWindow(win.win)).toBe(true)
  win.report(['a.ts'])
  const kept = mayCloseWindow(win.win)
  await win.answer(false)
  expect(await kept).toBe(false)
  const closes = mayCloseWindow(win.win)
  expect(await mayCloseWindow(win.win)).toBe(false)
  await win.answer(true)
  expect(await closes).toBe(true)
  win.leave('close')
  await settle()
  expect([win.asked.length, win.done]).toEqual([2, ['close']])
})

test('nothing is asked once the files are saved, or while the app quits', async () => {
  const saved = openWindow()
  saved.report(['a.ts'])
  saved.report([])
  saved.leave('close')
  await settle()
  expect([saved.asked, saved.done]).toEqual([[], ['close']])
  const quitting = openWindow({ quitting: true })
  quitting.report(['a.ts'])
  quitting.leave('close')
  await settle()
  expect([quitting.asked, quitting.done]).toEqual([[], ['close']])
})

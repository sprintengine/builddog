// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import type { FileDropPayload } from './terminalDrop'

const started: string[][] = []
let settle: (started: boolean) => void = () => {}
;(window as unknown as { api: unknown }).api = {
  startFileDrag: (paths: string[]) => {
    started.push(paths)
    return new Promise<boolean>((resolve) => {
      settle = resolve
    })
  },
}

const { dragFilesOutOfWindow, endOutgoingFileDrag, moveDropEffect, outgoingFileDragPayload } =
  await import('./outgoingFileDrag')

const payload = (...paths: string[]): FileDropPayload => ({
  version: 1,
  workspaceId: 'ws-1',
  rootPath: '/Users/dev/app',
  files: paths.map((path) => ({ path, name: path.split('/').at(-1)! })),
})
const files = { types: ['Files'] }
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  endOutgoingFileDrag()
  started.length = 0
})

test('the rows go out through the system, and a drop of files meanwhile is those rows', async () => {
  let prevented = false
  let ended = 0
  const rows = payload('/Users/dev/app/README.md')
  const handed = dragFilesOutOfWindow({ preventDefault: () => (prevented = true) }, rows, () => ended++)
  expect(handed).toBe(true)
  expect(prevented).toBe(true)
  expect(started).toEqual([['/Users/dev/app/README.md']])
  expect(outgoingFileDragPayload(files)).toBe(rows)
  expect(outgoingFileDragPayload({ types: ['text/plain'] })).toBeNull()

  settle(true)
  await flush()
  expect(ended).toBe(1)
  expect(outgoingFileDragPayload(files)).toBeNull()
})

test('a drop in the window ends the drag once its targets have read it', async () => {
  let ended = 0
  dragFilesOutOfWindow({ preventDefault: () => {} }, payload('/Users/dev/app/a.ts'), () => ended++)
  window.dispatchEvent(new Event('drop'))
  expect(outgoingFileDragPayload(files)).not.toBeNull()
  await flush()
  expect(ended).toBe(1)
  expect(outgoingFileDragPayload(files)).toBeNull()
})

test('the pointer moving with no button held ends a drag the system did not report', () => {
  let ended = 0
  dragFilesOutOfWindow({ preventDefault: () => {} }, payload('/Users/dev/app/a.ts'), () => ended++)
  window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1 }))
  expect(ended).toBe(0)
  window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))
  expect(ended).toBe(1)
})

test("another machine's files keep the page's own drag", () => {
  let prevented = false
  const handed = dragFilesOutOfWindow(
    { preventDefault: () => (prevented = true) },
    payload('ssh://build-box/home/dev/a.ts'),
    () => {},
  )
  expect(handed).toBe(false)
  expect(prevented).toBe(false)
  expect(started).toEqual([])
})

test('a move asks for the effect that the drag offers', () => {
  expect(moveDropEffect({ effectAllowed: 'copyMove' })).toBe('move')
  expect(moveDropEffect({ effectAllowed: 'all' })).toBe('move')
  expect(moveDropEffect({ effectAllowed: 'copy' })).toBe('copy')
})

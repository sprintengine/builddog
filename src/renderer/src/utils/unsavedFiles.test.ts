// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import { followUnsavedEditorFiles, setUnsavedFiles } from './unsavedFiles'

afterEach(() => setUnsavedFiles([]))

/** Whether the page asks before it goes. */
const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

test('the window asks before it goes only while a file is unsaved, and tells the desktop app which', () => {
  const told: string[][] = []
  Object.assign(window, { api: { setUnsavedFiles: (names: string[]) => told.push(names) } })
  const view = (isDirty: boolean) => ({
    editorState: {
      openFiles: [
        { name: 'a.ts', isDirty },
        { name: 'b.ts', isDirty: false },
      ],
    },
  })
  let state = { chatViews: [view(false)] }
  let listener: (state: unknown, before: unknown) => void = () => undefined
  const set = (chatViews: (typeof state)['chatViews']) => {
    const before = state
    state = { chatViews }
    listener(state, before)
  }
  followUnsavedEditorFiles({
    getState: () => state,
    subscribe: (next: typeof listener) => ((listener = next), () => undefined),
  } as never)
  expect(asks()).toBe(false)
  set([view(true)])
  expect(asks()).toBe(true)
  set([view(true)])
  set([view(false)])
  expect(asks()).toBe(false)
  expect(told).toEqual([['a.ts'], []])
})

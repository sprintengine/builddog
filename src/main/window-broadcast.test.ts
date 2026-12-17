import { beforeEach, expect, test, vi } from 'vitest'

type FakeWindow = {
  name: string
  destroyed: boolean
  contentsDestroyed: boolean
  focused: boolean
  sent: unknown[][]
  isDestroyed(): boolean
  isFocused(): boolean
  webContents: { isDestroyed(): boolean; send(...args: unknown[]): void }
}

const state = vi.hoisted(() => ({ windows: [] as unknown[] }))

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => state.windows } }))

const { anyWindowFocused, broadcastToAllWindows } = await import('./window-broadcast')

function fakeWindow(
  name: string,
  patch: Partial<Pick<FakeWindow, 'destroyed' | 'contentsDestroyed' | 'focused'>> = {},
) {
  const win: FakeWindow = {
    name,
    destroyed: false,
    contentsDestroyed: false,
    focused: false,
    ...patch,
    sent: [],
    isDestroyed: () => win.destroyed,
    isFocused: () => win.focused,
    webContents: {
      isDestroyed: () => win.contentsDestroyed,
      send: (...args) => void win.sent.push(args),
    },
  }
  return win
}

let live: FakeWindow
let other: FakeWindow
let closed: FakeWindow
let closing: FakeWindow

beforeEach(() => {
  live = fakeWindow('live')
  other = fakeWindow('other')
  closed = fakeWindow('closed', { destroyed: true })
  closing = fakeWindow('closing', { contentsDestroyed: true })
  state.windows = [live, other, closed, closing]
})

test('a push reaches every live window and skips the ones that are closed or closing', () => {
  broadcastToAllWindows('thing:changed', { id: 1 })
  expect(live.sent).toEqual([['thing:changed', { id: 1 }]])
  expect(other.sent).toEqual([['thing:changed', { id: 1 }]])
  expect(closed.sent).toEqual([])
  expect(closing.sent).toEqual([])
})

test('the app is focused when a live window is, and a closed window that claims focus does not count', () => {
  expect(anyWindowFocused()).toBe(false)
  closed.focused = true
  expect(anyWindowFocused()).toBe(false)
  other.focused = true
  expect(anyWindowFocused()).toBe(true)
})

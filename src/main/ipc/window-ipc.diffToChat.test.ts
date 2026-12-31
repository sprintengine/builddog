import { expect, test, vi } from 'vitest'

// "Add to chat" from a window that has no chat in it, through the handler: a
// chat that has no room for the quote is heard as that, in the window that sent it.

type Answer = { noRoom?: true } | null
const fakes = vi.hoisted(() => ({ windows: [] as unknown[] }))
vi.mock('electron', () => ({
  app: { on: () => undefined, whenReady: () => new Promise(() => undefined) },
  screen: {},
  shell: {},
  powerMonitor: { on: () => undefined },
  BrowserWindow: {
    getAllWindows: () => fakes.windows,
    getFocusedWindow: () => null,
    fromWebContents: (contents: { window: unknown }) => contents.window,
  },
}))
const { registerWindowIpc } = await import('./window-ipc')

/** A window whose chat answers a quote as told: null takes it nowhere. */
function windowThatAnswers(answer: Answer, hear: (channel: string, ...args: unknown[]) => void) {
  const window = {
    focused: false,
    isDestroyed: () => false,
    isMinimized: () => false,
    focus: () => void (window.focused = true),
    webContents: {
      window: null as unknown,
      send: (_channel: string, request: { requestId: string }) => {
        if (answer) hear('window:diff-to-chat-ack', { sender: window.webContents }, request.requestId, answer.noRoom)
      },
    },
  }
  window.webContents.window = window
  return window
}

test.each([
  ['takes it', {}, { accepted: true }, true],
  ['has no room for it', { noRoom: true }, { accepted: false, noRoom: true }, false],
] as const)('a quote for a chat that %s', async (_, answer, result, focused) => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const heard = new Map<string, (...args: unknown[]) => void>()
  const sender = windowThatAnswers(null, () => undefined)
  const holder = windowThatAnswers(answer, (channel, ...args) => heard.get(channel)?.(...args))
  fakes.windows = [sender, holder]
  registerWindowIpc(
    {
      handle: (channel: string, handler: () => unknown) => handlers.set(channel, handler),
      on: (channel: string, listener: () => void) => heard.set(channel, listener),
      removeListener: (channel: string) => heard.delete(channel),
    } as never,
    { isAuxWindow: (window: unknown) => window === sender } as never,
  )
  const send = handlers.get('window:diff-to-chat')!
  expect(await send({ sender: sender.webContents }, { workspaceId: 'ws', text: 'words' })).toEqual(result)
  expect(holder.focused).toBe(focused)
})

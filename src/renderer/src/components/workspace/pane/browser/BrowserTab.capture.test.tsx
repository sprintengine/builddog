import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import { farViewOf, windowViewsOf } from '../../../../utils/windowViews.test-helper'

// Save and Send in a browser tab beside another machine's chat, which this
// window holds by its address with no record: main cannot write the picture
// for it, so the picture goes to that machine, and its agent is told the path
// as that machine spells it.

const seen = vi.hoisted(() => ({
  folder: null as string | null,
  saved: [] as unknown[],
  answer: '',
  quoted: [] as string[],
  handedOver: [] as unknown[],
  taken: null as { accepted: boolean; refused?: boolean } | null,
  copied: [] as string[],
}))
vi.mock('../../../panels/agentChat/paneFolder', () => ({
  usePaneFolder: () => ({ found: true, folderPath: seen.folder }),
}))
vi.mock('../../../../studio/files', () => ({
  filesApi: {
    saveCapture: async (folder: string, input: unknown) => {
      seen.saved.push([folder, input])
      return seen.answer
    },
  },
}))
vi.mock('../../../panels/agentChat/composerHandoff', () => ({
  deliverPageQuoteToWorkspaceChat: () => null,
  deliverQuoteToWorkspaceChat: (_workspaceId: string, text: string) => {
    seen.quoted.push(text)
    return 'agent'
  },
}))

let dom: JSDOM
let wroteHere = 0

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  for (const name of ['HTMLElement', 'Element', 'Node'] as const) anyGlobal[name] = dom.window[name]
  anyGlobal.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
  anyGlobal.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
  anyGlobal.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  ;(dom.window as unknown as Record<string, unknown>).api = new Proxy(
    {
      platform: 'darwin',
      getWindowZoomFactor: () => 1,
      browserConfig: async () => ({ partition: 'persist:test', preloadUrl: 'file:///guest.js' }),
      browserCapture: async () => {
        wroteHere += 1
        return { ok: true, path: '/Users/dev/shot.png', width: 1, height: 1 }
      },
      sendDiffToChat: async (input: unknown) => {
        seen.handedOver.push(input)
        if (!seen.taken) throw new Error('The other window has closed.')
        return seen.taken
      },
      clipboardWriteText: async (text: string) => void seen.copied.push(text),
      browserCaptureImage: async () => ({ ok: true, name: 'screenshot-localhost', dataBase64: 'iVBORw0KGgo=' }),
    } as Record<string, unknown>,
    {
      get: (target, key: string) =>
        key in target ? target[key] : key.startsWith('on') ? () => () => {} : () => Promise.resolve(undefined),
    },
  )
})

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  seen.saved.length = 0
  seen.quoted.length = 0
  seen.handedOver.length = 0
  seen.copied.length = 0
  wroteHere = 0
})

async function choose(route: string, item: string, paneHost: 'pop-out' | null = null): Promise<string> {
  const { useWorkspaceStore } = await import('../../../../store/workspaceStore')
  const { BrowserTab } = await import('./BrowserTab')
  const view = farViewOf(route, 'c-1')
  const seeded = windowViewsOf([])
  useWorkspaceStore.setState({ ...seeded, chatViews: [view], activeChat: view.key })
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  cleanup = () => {
    act(() => root.unmount())
    host.remove()
  }
  const tab = { id: 'tab-1', kind: 'browser', url: 'http://localhost:5173/' } as WorkspacePaneTab
  const { PaneHostContext } = await import('../paneHost')
  const drawn = React.createElement(BrowserTab, { workspaceId: view.key, tab, active: true })
  await act(async () =>
    root.render(paneHost ? React.createElement(PaneHostContext.Provider, { value: paneHost }, drawn) : drawn),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Screenshot"]')!.click())
  const row = Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (each) => each.textContent === item,
  )
  assert.ok(row, `${item} is in the menu`)
  assert.notEqual(row.getAttribute('aria-disabled'), 'true')
  assert.ok(!row.disabled)
  await act(async () => {
    row.click()
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
  return view.key
}

test.each([
  ['ssh:box', 'ssh://box/home/dev/app', 'ssh://box/home/dev/.builddog/shot.png'],
  [
    'wsl:Ubuntu',
    '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app',
    '\\\\wsl.localhost\\Ubuntu\\home\\dev\\.builddog\\shot.png',
  ],
  ['tailnet:pair-1', 'paired://pair-1/home/dev/app', 'paired://pair-1/home/dev/.builddog/shot.png'],
])(
  'Send to agent beside a chat on %s saves the picture there and names it as that machine does',
  async (route, folder, answer) => {
    Object.assign(seen, { folder, answer })
    await choose(route, 'Send to agent')
    assert.deepEqual(seen.saved, [[folder, { name: 'screenshot-localhost', dataBase64: 'iVBORw0KGgo=' }]])
    assert.deepEqual(seen.quoted, ['Look at the screenshot at /home/dev/.builddog/shot.png'])
    assert.equal(wroteHere, 0, 'nothing is written on this computer')
  },
)

test('Save beside another machine’s chat saves the picture there', async () => {
  Object.assign(seen, { folder: 'ssh://box/home/dev/app', answer: 'ssh://box/home/dev/.builddog/shot.png' })
  await choose('ssh:box', 'Save to workspace')
  assert.equal(seen.saved.length, 1)
  assert.deepEqual(seen.quoted, [])
})

test('Send to agent from a browser in a window of its own goes to the window that holds the chat', async () => {
  const { useToastStore } = await import('../../../../store/toastStore')
  const titles = () => useToastStore.getState().toasts.map((toast) => toast.title)
  Object.assign(seen, { folder: 'ssh://box/home/dev/app', answer: 'ssh://box/home/dev/.builddog/shot.png' })

  seen.taken = { accepted: true }
  useToastStore.setState({ toasts: [] })
  const workspaceId = await choose('ssh:box', 'Send to agent', 'pop-out')
  assert.deepEqual(seen.handedOver, [{ workspaceId, text: 'Look at the screenshot at /home/dev/.builddog/shot.png' }])
  assert.deepEqual(seen.quoted, [], 'nothing is put in a composer that this window does not draw')
  assert.deepEqual(seen.copied, [])
  assert.deepEqual(titles(), ['Screenshot sent to the agent'])

  // No chat took it, the chat refused it, or the hand-off failed: the path is copied, and the toast says so.
  for (const taken of [{ accepted: false }, { accepted: true, refused: true }, null]) {
    cleanup?.()
    seen.taken = taken
    seen.copied.length = 0
    useToastStore.setState({ toasts: [] })
    await choose('ssh:box', 'Send to agent', 'pop-out')
    assert.deepEqual(seen.copied, ['/home/dev/.builddog/shot.png'])
    assert.ok(!titles().includes('Screenshot sent to the agent'))
  }
})

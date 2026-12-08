import assert from 'node:assert/strict'

// A pane whose chat is on another machine draws that machine's panels. An
// extension that only that machine has installed is not one that this window
// runs or has switched on, so its tab is drawn and that machine's
// subscription says whether the panel is served. A pane whose chat is this
// window's own still holds an extension's tab to this window's switches.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { WorkspacePaneTab } from '../../../../../shared/workspace'

const chatMachine = vi.hoisted(() => ({ environment: null as { route: string; name: string } | null }))

vi.mock('../../panels/agentChat/paneChat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../panels/agentChat/paneChat')>()),
  usePaneChat: () =>
    chatMachine.environment
      ? { environment: chatMachine.environment, chatId: 'chat-1', listed: {} }
      : { environment: null, chatId: 'ws' },
}))
vi.mock('../../extensions/ExtensionSurfaceMount', () => ({
  ExtensionSurfaceMount: ({ extensionKey }: { extensionKey: string }) =>
    React.createElement('div', { 'data-extension-panel': extensionKey }),
}))

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement | null = null

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  ;(dom.window as unknown as Record<string, unknown>).api = new Proxy(
    { platform: 'darwin', onConversationEvent: () => () => {} } as Record<string, unknown>,
    {
      get: (target, key: string) => (key in target ? target[key] : () => Promise.resolve(undefined)),
    },
  )
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  chatMachine.environment = null
})

const tab = { id: 'board', kind: 'extension', extension: { key: 'remote.only', panel: 'board' } } as WorkspacePaneTab

async function draw(): Promise<HTMLElement> {
  const { WorkspacePaneBody } = await import('./WorkspacePaneBody')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(
      React.createElement(WorkspacePaneBody, {
        workspaceId: 'ws',
        tabs: [tab],
        activeTabId: 'board',
        selectedTabId: 'board',
        collapsed: false,
      }),
    )
  })
  return host
}

test('an extension installed only on the chat’s machine has its tab drawn, whatever this window runs', async () => {
  chatMachine.environment = { route: 'tailnet:c1', name: 'build-box' }
  const drawn = await draw()
  assert.ok(drawn.querySelector('[data-extension-panel="remote.only"]'), 'the panel is drawn')
  assert.equal(drawn.querySelector('[role="note"]'), null, 'and not shown as unavailable')
})

test('a pane whose chat is this window’s own shows an extension that this window does not run as unavailable', async () => {
  const drawn = await draw()
  assert.equal(drawn.querySelector('[data-extension-panel]'), null)
  assert.ok(drawn.querySelector('[role="note"]'))
})

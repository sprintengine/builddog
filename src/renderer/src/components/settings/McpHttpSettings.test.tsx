// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { McpHttpStatus } from '../../../../shared/mcp-http'
import { ConfirmActionHost } from '../actions/confirmAction'

const { LocalMcpAccess } = await import('./AutomationServerSettings')

const off: McpHttpStatus = { running: false, url: null, clients: [], lastError: null }
const on: McpHttpStatus = {
  running: true,
  url: 'http://127.0.0.1:41234/mcp',
  clients: [{ id: 'c1', name: 'editor', createdAt: 1, lastUsedAt: null }],
  lastError: null,
}

let root: Root
let host: HTMLDivElement
let status: McpHttpStatus
const clipboard = vi.fn(async (_text: string) => undefined)
const revoke = vi.fn(async (_id: string) => off)
const create = vi.fn(async (name: string) => ({
  ok: true,
  status: on,
  client: { id: 'c1', name, createdAt: 1, lastUsedAt: null },
  token: 'semcp_secret',
  url: on.url,
}))

beforeEach(() => {
  status = off
  clipboard.mockClear()
  revoke.mockClear()
  create.mockClear()
  Object.assign(window, {
    api: {
      automationGetStatus: vi.fn(async () => ({
        running: true,
        socketPath: null,
        bridgeScriptPath: null,
        lastError: null,
      })),
      mcpHttpStatus: vi.fn(async () => status),
      mcpHttpCreate: create,
      mcpHttpRevoke: revoke,
      clipboardWriteText: clipboard,
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(): Promise<void> {
  await act(async () =>
    root.render(
      <>
        <LocalMcpAccess />
        <ConfirmActionHost />
      </>,
    ),
  )
}
const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === name,
  )
  if (!found) throw new Error(`No button "${name}"`)
  return found
}

const add = async (): Promise<void> => {
  await act(async () => button('Add').click())
  await act(async () => button('Add an MCP client on this computer').click())
}

test('Add a client names it, then shows and copies the URL with its token as a client configuration', async () => {
  await render()
  expect(host.textContent).toContain('Off')
  await add()
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'editor')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => button('Add client').click())
  expect(create).toHaveBeenCalledWith('editor')
  // Nothing goes on the clipboard until it is asked for.
  expect(clipboard).not.toHaveBeenCalled()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('semcp_secret')
  await act(async () => button('Copy').click())
  const copied = JSON.parse(clipboard.mock.calls[0]![0])
  expect(copied).toEqual({
    mcpServers: {
      builddog: {
        type: 'http',
        url: 'http://127.0.0.1:41234/mcp',
        headers: { Authorization: 'Bearer semcp_secret' },
      },
    },
  })
  await act(async () => button('Done').click())
  expect(host.textContent).toContain('http://127.0.0.1:41234/mcp')
  expect(document.body.textContent).not.toContain('semcp_secret')
})

test('the Enter that commits a word in an input method makes no token', async () => {
  await render()
  await add()
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'へんしゅう')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const enter = (isComposing: boolean) =>
    act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true })))
  await enter(true)
  expect(create).not.toHaveBeenCalled()
  await enter(false)
  expect(create).toHaveBeenCalledWith('へんしゅう')
})

test('an empty list says that there are none here, and only once it has been read', async () => {
  let answer!: (next: McpHttpStatus) => void
  const read = vi.fn(() => new Promise<McpHttpStatus>((resolve) => (answer = resolve)))
  Object.assign(window.api, { mcpHttpStatus: read })
  await render()
  expect(host.textContent).toContain('Checking who has access…')
  expect(host.textContent).not.toContain('No MCP clients')
  await act(async () => answer(off))
  // Not that nobody else has access: this tab lists browsers that do.
  expect(host.textContent).toContain('No MCP clients on this computer')
  expect(host.textContent).not.toContain('Nobody but you')
})

test('clients that cannot be read are said to be unread, not absent', async () => {
  Object.assign(window.api, { mcpHttpStatus: vi.fn(async () => Promise.reject(new Error('gone'))) })
  await render()
  expect(host.querySelector('ul')?.textContent).toMatch(/MCP clients on this computer.*Try again/)
  expect(host.textContent).not.toContain('No MCP clients')
})

test('a client is revoked after asking', async () => {
  status = on
  await render()
  await act(async () => button('Remove access').click())
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (candidate) => candidate.textContent?.trim() === 'Remove access',
  )!
  await act(async () => confirm.click())
  expect(revoke).toHaveBeenCalledWith('c1')
  expect(host.textContent).not.toContain('Not used yet')
})

test('a web tab lists and revokes the clients, and is not offered a token', async () => {
  status = on
  Object.assign(window.api, { clientCapabilities: [] })
  await render()
  expect(host.textContent).toContain('editor')
  expect(host.textContent).toContain(
    'Make a new MCP URL in the desktop app, or on the server with studio-server mcp-token --name <client>.',
  )
  expect(() => button('Add')).toThrow()
  expect(create).not.toHaveBeenCalled()
})

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { STUDIO_WORKSPACE_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import { shownChatIdsByRoute } from '../../shared/workspace-sync'
import { createShownChatsPush } from './shown-chats-push'

// The desktop tells each server that it owns which of that server's chats its
// windows have in front: on connect, again when that list changes, never the
// same list twice, again after a send that failed, and not to a server whose
// connection has closed.

type Sent = { route: string; workspaceIds: string[] }

function fakeOwner(route: string, sent: Sent[], options: { fail?: () => boolean } = {}) {
  let resolveClosed: () => void = () => undefined
  const closed = new Promise<void>((resolve) => (resolveClosed = resolve))
  const client = {
    state: 'open' as StudioClient['state'],
    closed,
    supports: (capability: string) => capability === STUDIO_WORKSPACE_SYNC_CAPABILITY,
    request: async (method: string, params: { desktop: string; workspaceIds: string[] }) => {
      assert.equal(method, 'workspaceSync.setShownChats')
      assert.equal(params.desktop, 'env-desktop')
      if (options.fail?.()) throw new Error('the server went away')
      sent.push({ route, workspaceIds: params.workspaceIds })
      return {}
    },
  }
  return {
    client: client as unknown as StudioClient,
    close() {
      client.state = 'closed'
      resolveClosed()
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function desktop() {
  let shown = new Map<string, string[]>()
  const listeners = new Set<() => void>()
  const push = createShownChatsPush({
    desktop: 'env-desktop',
    shownFor: (route) => shown.get(route) ?? [],
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
  return {
    push,
    show(next: Record<string, string[]>) {
      shown = new Map(Object.entries(next))
      for (const listener of listeners) listener()
    },
  }
}

test('each server is told its own chats on screen, on connect and when they change, never twice', async () => {
  const sent: Sent[] = []
  const here = desktop()
  here.show({ 'wsl:Ubuntu': ['b', 'a'] })
  here.push.follow('wsl:Ubuntu', fakeOwner('wsl:Ubuntu', sent).client)
  here.push.follow('ssh:build-box', fakeOwner('ssh:build-box', sent).client)
  await settle()
  assert.deepEqual(sent, [
    { route: 'wsl:Ubuntu', workspaceIds: ['a', 'b'] },
    { route: 'ssh:build-box', workspaceIds: [] },
  ])

  // A change that moves only one server's chats tells only that server.
  here.show({ 'wsl:Ubuntu': ['a', 'b'], 'ssh:build-box': ['c'] })
  await settle()
  assert.deepEqual(sent.slice(2), [{ route: 'ssh:build-box', workspaceIds: ['c'] }])
})

test('a send that failed goes again with the next change, and a closed server is told nothing', async () => {
  const sent: Sent[] = []
  const here = desktop()
  let failing = true
  const owner = fakeOwner('wsl:Ubuntu', sent, { fail: () => failing })
  here.show({ 'wsl:Ubuntu': ['a'] })
  here.push.follow('wsl:Ubuntu', owner.client)
  await settle()
  assert.deepEqual(sent, [])
  failing = false
  here.show({ 'wsl:Ubuntu': ['a'] })
  await settle()
  assert.deepEqual(sent, [{ route: 'wsl:Ubuntu', workspaceIds: ['a'] }])

  owner.close()
  await settle()
  here.show({ 'wsl:Ubuntu': [] })
  await settle()
  assert.equal(sent.length, 1)
})

test('the chats on screen are grouped by the route of the server that holds them', () => {
  const view = (key: string, route: string | null, chatId: string) => ({
    key,
    chatId,
    route,
    environmentId: 'env-1',
    layoutEditedAt: 0,
  })
  const shown = shownChatIdsByRoute({
    activeChat: 'own',
    workspaceWindows: [{ activeChat: 'wsl-1' }, { activeChat: 'ssh-1' }, { activeChat: null }] as never,
    chatViews: [
      view('own', null, 'mine'),
      view('wsl-1', 'wsl:Ubuntu', 'chat-1'),
      view('ssh-1', 'ssh:build-box', 'chat-2'),
      view('wsl-2', 'wsl:Ubuntu', 'chat-3'),
    ] as never,
  })
  // A chat that a window holds but does not have in front is not on screen; the desktop's own chats are not here.
  assert.deepEqual(Object.fromEntries([...shown].map(([route, ids]) => [route, [...ids]])), {
    'wsl:Ubuntu': ['chat-1'],
    'ssh:build-box': ['chat-2'],
  })
})

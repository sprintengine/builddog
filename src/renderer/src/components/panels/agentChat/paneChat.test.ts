import { expect, test } from 'vitest'

import { environmentConversationTransport } from './environmentChat'
import { paneChatOfPairedTab, paneChatOfRecord, paneReachOf } from './paneChat'

// Every chat pane is given its chat by where it lives. A record here names its
// chat on this computer, an SSH machine or a WSL distribution; a paired chat's
// tab names it on that machine, as a chat this window keeps no record of.

test("a chat of this computer is its own Studio's, by its id", () => {
  expect(paneChatOfRecord({ id: 'chat-1', environment: undefined })).toEqual({ environment: null, chatId: 'chat-1' })
})

test("an SSH machine's chat and a WSL distribution's are those environments', and their transport is theirs", () => {
  const ssh = paneChatOfRecord({ id: 'chat-2', environment: { kind: 'ssh', id: 'build-box', label: 'build-box' } })
  expect(ssh).toEqual({ environment: { route: 'ssh:build-box', name: 'build-box' }, chatId: 'chat-2' })
  expect(environmentConversationTransport(ssh.environment!).environment.route).toBe('ssh:build-box')

  const wsl = paneChatOfRecord({ id: 'chat-3', environment: { kind: 'wsl', id: 'Ubuntu', label: 'WSL: Ubuntu' } })
  expect(wsl).toEqual({ environment: { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' }, chatId: 'chat-3' })
  expect(environmentConversationTransport(wsl.environment!).environment.route).toBe('wsl:Ubuntu')
})

test("a paired chat's tab names its chat on that machine, read off that machine's list", () => {
  expect(
    paneChatOfPairedTab({
      connectionId: 'connection',
      machineName: 'mac-mini',
      remoteWorkspaceId: 'far-chat',
      remoteAgentId: 'far-agent',
      title: 'Router work',
    }),
  ).toEqual({
    chat: {
      environment: { route: 'tailnet:connection', name: 'mac-mini' },
      chatId: 'far-chat',
      listed: { connectionId: 'connection', title: 'Router work' },
    },
    agentId: 'far-agent',
  })
  expect(paneChatOfPairedTab({ connectionId: 'connection', remoteWorkspaceId: 'far-chat' })).toBeNull()
  expect(paneChatOfPairedTab(undefined)).toBeNull()
})

test("a paired chat's attached record names that machine and its chat there", () => {
  const origin = {
    connectionId: 'connection',
    machineName: 'mac-mini',
    workspaceId: 'far-project',
    workspaceName: 'demo-app',
    workspaceRoot: '/Users/dev/demo-app',
    sessionId: 'conversation:far-chat:far-agent',
  }
  const chat = paneChatOfRecord({ id: 'attached', environment: undefined, remoteOrigin: origin })
  expect(chat).toEqual({ environment: { route: 'tailnet:connection', name: 'mac-mini' }, chatId: 'far-chat' })
})

test('what opens beside a chat is read off its address, for all four kinds', () => {
  expect(paneReachOf({ environment: null })).toEqual({ machine: null, files: true, terminal: {} })
  // An SSH machine's Files and Git are asked there; its server runs no terminals.
  expect(paneReachOf({ environment: { route: 'ssh:build-box', name: 'dev@build-box' } })).toEqual({
    machine: 'dev@build-box',
    files: true,
    terminal: null,
  })
  // A WSL distribution's terminals are this computer's `wsl.exe`, picked by its route.
  expect(paneReachOf({ environment: { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' } })).toEqual({
    machine: 'WSL: Ubuntu',
    files: true,
    terminal: { hostId: 'wsl:Ubuntu' },
  })
  expect(paneReachOf({ environment: { route: 'tailnet:connection', name: 'mac-mini' } })).toEqual({
    machine: 'mac-mini',
    files: false,
    terminal: null,
  })
})

test("a chat's CLI host is read off its address: a distribution's for a WSL chat, its folder's for this computer's", async () => {
  const { chatHostIdOf } = await import('./paneChat')
  expect(chatHostIdOf('wsl:Ubuntu', '/home/dev/app')).toBe('wsl:Ubuntu')
  expect(chatHostIdOf(null, '/Users/dev/app')).toBe('local')
  expect(chatHostIdOf('local', '/Users/dev/app')).toBe('local')
  expect(chatHostIdOf(null, '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app')).toBe('wsl:Ubuntu')
  // A chat on another machine runs that machine's own.
  expect(chatHostIdOf('ssh:m1', '/srv/app')).toBeUndefined()
  expect(chatHostIdOf('tailnet:c1', null)).toBeUndefined()
})

test("Create PR is asked of this computer's and a paired desktop's server, by the chat's address", async () => {
  const { chatServerOpensPullRequests } = await import('./paneChat')
  expect(chatServerOpensPullRequests(null)).toBe(true)
  expect(chatServerOpensPullRequests('tailnet:c1')).toBe(true)
  expect(chatServerOpensPullRequests('ssh:m1')).toBe(false)
  expect(chatServerOpensPullRequests('wsl:Ubuntu')).toBe(false)
})

import { expect, test } from 'vitest'

import { environmentConversationTransport } from './environmentChat'
import { paneChatOfPairedTab, paneChatOfView, paneReachOf } from './paneChat'

// Every chat pane is given its chat by where it lives: its view's address. A
// paired desktop's chat is read off that machine's list, as a chat this window
// keeps no record of.

test("a chat of this computer is its own Studio's, by its id", () => {
  expect(paneChatOfView({ route: null, chatId: 'chat-1' })).toEqual({ environment: null, chatId: 'chat-1' })
})

test("an SSH machine's chat and a WSL distribution's are those environments', read off their lists, over their transport", () => {
  // Named by the environment list; a route no list names yet is named by itself.
  const ssh = paneChatOfView({ route: 'ssh:build-box', chatId: 'chat-2' })
  expect(ssh).toEqual({ environment: { route: 'ssh:build-box', name: 'ssh:build-box' }, chatId: 'chat-2', listed: {} })
  expect(environmentConversationTransport(ssh.environment!).environment.route).toBe('ssh:build-box')

  const wsl = paneChatOfView({ route: 'wsl:Ubuntu', chatId: 'chat-3' })
  expect(wsl).toEqual({ environment: { route: 'wsl:Ubuntu', name: 'wsl:Ubuntu' }, chatId: 'chat-3', listed: {} })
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
      listed: { title: 'Router work' },
    },
    agentId: 'far-agent',
  })
  expect(paneChatOfPairedTab({ connectionId: 'connection', remoteWorkspaceId: 'far-chat' })).toBeNull()
  expect(paneChatOfPairedTab(undefined)).toBeNull()
})

test("a view at a paired desktop's address is that machine's chat, read off its list", () => {
  const chat = paneChatOfView({ route: 'tailnet:connection', chatId: 'far-chat' })
  expect(chat).toEqual({
    environment: { route: 'tailnet:connection', name: 'tailnet:connection' },
    chatId: 'far-chat',
    listed: {},
  })
})

test('what opens beside a chat is read off its address, for all four kinds', () => {
  expect(paneReachOf({ environment: null, chatId: 'chat-1' })).toEqual({ machine: null, files: true, terminal: {} })
  // An SSH machine's Files, Git and terminals are asked there, its terminals of its own server.
  const ssh = { route: 'ssh:build-box', name: 'dev@build-box' }
  expect(paneReachOf({ environment: ssh, chatId: 'chat-1' })).toEqual({
    machine: 'dev@build-box',
    files: true,
    terminal: { server: { target: ssh, chatId: 'chat-1' } },
  })
  // A WSL distribution's terminals are this computer's `wsl.exe`, picked by its route.
  expect(paneReachOf({ environment: { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' }, chatId: 'chat-1' })).toEqual({
    machine: 'WSL: Ubuntu',
    files: true,
    terminal: { hostId: 'wsl:Ubuntu' },
  })
  // A paired desktop's Files, Git and terminals are asked of its own server, its terminals under the chat's id there.
  const paired = { route: 'tailnet:connection', name: 'mac-mini' }
  expect(paneReachOf({ environment: paired, chatId: 'chat-1' })).toEqual({
    machine: 'mac-mini',
    files: true,
    terminal: { server: { target: paired, chatId: 'chat-1' } },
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

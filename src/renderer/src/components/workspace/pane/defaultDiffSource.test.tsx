// @vitest-environment jsdom
import { expect, test } from 'vitest'

import type { ChatBinding } from '../../panels/agentChat/chatBinding'
import type { ConversationTransport } from '../../panels/agentChat/conversationTransport'

// The pane's own "+ → Diff" names no repository. For another machine's chat
// held by its address, its changes are read from that machine over its route;
// a paired desktop's that reads none gets nothing, never a folder here.

const { useWorkspaceStore } = await import('../../../store/workspaceStore')
const { chatViewOfWorkspace } = await import('../../../store/windowChatViews')
const { publishRemoteChat } = await import('../../panels/agentChat/remoteChatRegistry')
const { openDiffTab } = await import('./popout/panePopOutHost')
const { defaultDiffSource } = await import('./defaultDiffSource')

function hold(key: string, route: string) {
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [
      {
        key,
        chatId: 'far-chat',
        route,
        environmentId: key.split(':')[0],
        layoutModel: { global: {}, layout: { type: 'row', children: [] } },
        layoutEditedAt: 0,
      },
    ] as never,
    workspaceWindows: [{ id: 'primary', kind: 'primary', chats: [key], activeChat: key }] as never,
  })
}

function publish(key: string, route: string, hostChanges: boolean) {
  return publishRemoteChat(key, {
    agentId: 'a1',
    key: { connectionId: route, workspaceId: 'far-chat', agentId: 'a1' },
    route,
    machineName: 'dev@build-box',
    hostChanges,
    transport: {} as ConversationTransport,
    binding: {} as ChatBinding,
    subagents: [],
    subagentTransport: () => ({}) as ConversationTransport,
  })
}

test("+ → Diff on an SSH machine's chat held by its address reads that machine's changes over its route", () => {
  const key = 'env-box1-0000000000000001:far-chat'
  hold(key, 'ssh:box1')
  const take = publish(key, 'ssh:box1', true)
  try {
    openDiffTab(key)
    const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), key)?.paneState?.tabs ?? []
    expect(tabs.map((tab) => tab.diff?.paired?.route)).toEqual(['ssh:box1'])
  } finally {
    take()
  }
})

test("a paired desktop's chat that reads no changes for this window gets no folder of this computer's", () => {
  expect(
    defaultDiffSource({
      recordRoot: null,
      recorded: false,
      listedFolder: null,
      listed: {
        key: { connectionId: 'pair-1', workspaceId: 'far-chat', agentId: 'a1' },
        agentId: 'a1',
        machineName: 'mac-mini',
        hostChanges: false,
      },
    }),
  ).toBeNull()
  // A chat this window keeps a record of reads its own checkout.
  expect(defaultDiffSource({ recordRoot: '/Users/dev/app', recorded: true, listedFolder: null, listed: null })).toEqual(
    {
      kind: 'repo',
      repoRoot: '/Users/dev/app',
    },
  )
})

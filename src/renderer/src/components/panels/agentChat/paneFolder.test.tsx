// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { PaneFolder } from './paneFolder'

// The folder the panes beside a chat work in: its record's, or for another
// machine's chat kept by its address alone, the one that machine's list says,
// spelled as this computer asks that machine for it.

const BOX = 'env-box1-0000000000000001'
const rows = {
  browse: {
    workspaces: [
      {
        id: 'ssh-chat',
        folderPath: '/home/dev/proj',
        row: { worktree: { branch: 'agent/x', projectFolder: '/home/dev/proj' } },
      },
    ],
  },
}
const source = {
  snapshot: () => ({ rows }),
  welcome: () => null,
  subscribe: () => () => undefined,
  watchOpen: () => () => undefined,
}
vi.mock('../../../studio/environmentChats', async (original) => ({
  ...(await original<typeof import('../../../studio/environmentChats')>()),
  environmentChatSourceFor: () => source,
}))

const { useWorkspaceStore } = await import('../../../store/workspaceStore')
const { listedChatFolderOf, usePaneFolder } = await import('./paneFolder')

async function paneFolderOf(workspaceId: string): Promise<PaneFolder> {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let seen: PaneFolder | null = null
  function Probe() {
    seen = usePaneFolder(workspaceId)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await act(async () => root.unmount())
  return seen!
}

test("an SSH machine's chat with no record here has its folder and worktree from that machine's list", async () => {
  const key = `${BOX}:ssh-chat`
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [
      {
        key,
        chatId: 'ssh-chat',
        route: 'ssh:box1',
        environmentId: BOX,
        layoutModel: { global: {}, layout: { type: 'row', children: [] } },
        layoutEditedAt: 0,
      },
    ] as never,
    workspaceWindows: [{ id: 'primary', kind: 'primary', chats: [key], activeChat: key }] as never,
  })
  expect(await paneFolderOf(key)).toEqual({
    found: true,
    folderPath: 'ssh://box1/home/dev/proj',
    worktree: { branch: 'agent/x', repoRoot: 'ssh://box1/home/dev/proj' },
  })
})

test("a WSL distribution's folder is spelled as this computer reaches it, and an unknown chat has none", () => {
  const wsl = { rows: { browse: { workspaces: [{ id: 'w', folderPath: '/mnt/c/code/repo' }] } } } as never
  const [found, folder] = JSON.parse(listedChatFolderOf(wsl, 'wsl:Ubuntu', 'w')) as [boolean, string]
  expect(found).toBe(true)
  expect(folder.toLowerCase()).toBe('c:\\code\\repo')
  expect(JSON.parse(listedChatFolderOf(wsl, 'wsl:Ubuntu', 'other'))).toEqual([false, null, null])
})

test("a WSL distribution's list, already spelled for this computer by its client, keeps its folders as they are", () => {
  // Its client respells at its edge: `/home/dev/repo` arrives as the share,
  // `/mnt/c/code/repo` as the drive it mounts.
  const listed = {
    rows: {
      browse: {
        workspaces: [
          {
            id: 'home',
            folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
            row: { worktree: { branch: 'b', projectFolder: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' } },
          },
          { id: 'drive', folderPath: 'C:\\code\\repo' },
        ],
      },
    },
  } as never
  expect(JSON.parse(listedChatFolderOf(listed, 'wsl:Ubuntu', 'home'))).toEqual([
    true,
    '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    { branch: 'b', repoRoot: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' },
  ])
  expect(JSON.parse(listedChatFolderOf(listed, 'wsl:Ubuntu', 'drive'))).toEqual([true, 'C:\\code\\repo', null])
  // A paired desktop's and an SSH machine's lists are their own spelling, and are spelled here.
  const plain = { rows: { browse: { workspaces: [{ id: 'p', folderPath: 'C:\\code\\repo' }] } } } as never
  expect(JSON.parse(listedChatFolderOf(plain, 'tailnet:pair-1', 'p'))[1]).toBe('paired://pair-1/C:/code/repo')
  const ssh = { rows: { browse: { workspaces: [{ id: 'p', folderPath: '/home/dev/repo' }] } } } as never
  expect(JSON.parse(listedChatFolderOf(ssh, 'ssh:box1', 'p'))[1]).toBe('ssh://box1/home/dev/repo')
})

test('Files and a pane terminal of a record-less SSH chat work in its folder there', async () => {
  const { useWorkspaceFolderStatus } = await import('../../../hooks/useWorkspaceFolderStatus')
  const key = `${BOX}:ssh-chat`
  let seen: string | null = null
  function Probe() {
    seen = useWorkspaceFolderStatus(key).folderPath
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await act(async () => root.unmount())
  expect(seen).toBe('ssh://box1/home/dev/proj')
})

test("a Diff tab reading another machine's changes keeps that machine's route across a restart", async () => {
  const { normalizeWorkspacePaneState } = await import('../../../store/slices/workspacePaneSlice')
  const pane = normalizeWorkspacePaneState({
    open: true,
    tabs: [
      {
        id: 'd1',
        kind: 'diff',
        diff: {
          focusPath: null,
          focusKind: null,
          paired: {
            connectionId: 'ssh:box1',
            workspaceId: 'ssh-chat',
            agentId: 'a1',
            machineName: 'dev@build-box',
            route: 'ssh:box1',
          },
        },
      },
    ],
  })
  expect(pane?.tabs[0]?.diff?.paired?.route).toBe('ssh:box1')
})

test("a paired desktop's chat folder is spelled as that desktop's, never as one of this computer's of the same name", async () => {
  const paired = {
    rows: {
      browse: {
        workspaces: [
          {
            id: 'far',
            folderPath: '/Users/dev/proj',
            row: { worktree: { branch: 'b', projectFolder: '/Users/dev/proj' } },
          },
        ],
      },
    },
  } as never
  expect(JSON.parse(listedChatFolderOf(paired, 'tailnet:pair-1', 'far'))).toEqual([
    true,
    'paired://pair-1/Users/dev/proj',
    { branch: 'b', repoRoot: 'paired://pair-1/Users/dev/proj' },
  ])
  // Every panel that works by path reads the one hook: Files, Git and the editor ask that desktop for it.
  const key = 'env-desk-b-00000000000001:far-chat'
  rows.browse.workspaces.push({
    id: 'far-chat',
    folderPath: '/Users/dev/proj',
    row: { worktree: { branch: 'agent/x', projectFolder: '/Users/dev/proj' } },
  })
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [
      {
        key,
        chatId: 'far-chat',
        route: 'tailnet:pair-1',
        environmentId: 'env-desk-b-00000000000001',
        layoutModel: { global: {}, layout: { type: 'row', children: [] } },
        layoutEditedAt: 0,
      },
    ] as never,
    workspaceWindows: [{ id: 'primary', kind: 'primary', chats: [key], activeChat: key }] as never,
  })
  const folder = await paneFolderOf(key)
  expect(folder.folderPath).toBe('paired://pair-1/Users/dev/proj')
  expect(folder.worktree?.repoRoot).toBe('paired://pair-1/Users/dev/proj')
})

test("a paired desktop's chat folder is that desktop's own spelling, and a list it may not read says so", async () => {
  const { chatFolderThereOf } = await import('./paneFolder')
  const listed = { rows: { browse: { workspaces: [{ id: 'c', folderPath: '/Users/dev/app' }], gaps: [] } } } as never
  expect(JSON.parse(chatFolderThereOf(listed, 'c'))).toEqual([true, '/Users/dev/app', false])
  // Not yet listed: unknown, and it may still come.
  expect(JSON.parse(chatFolderThereOf(listed, 'other'))).toEqual([false, null, false])
  // The pairing may not read the list: no row will ever come, and the pane says so.
  const unread = {
    rows: { browse: { workspaces: [], gaps: [{ part: 'workspaces', code: 'scope_required', message: '' }] } },
  } as never
  expect(JSON.parse(chatFolderThereOf(unread, 'c'))).toEqual([false, null, true])
})

test("a shell beside another machine's chat waits for its folder, whichever server runs it", async () => {
  const { shellWaitsForFolder } = await import('./paneFolder')
  const { paneReachOf } = await import('./paneChat')
  const at = (route: string | null) =>
    paneReachOf({ environment: route ? { route, name: 'build-box' } : null, chatId: 'chat-1' })
  const waits = (route: string | null, found: boolean, known: boolean, override: string | null = null) =>
    shellWaitsForFolder(at(route), { found }, { known }, override)
  // A WSL distribution's shell is run by this computer, and still starts in the chat's folder there.
  expect(waits('wsl:Ubuntu', false, false)).toBe(true)
  expect(waits('wsl:Ubuntu', true, false)).toBe(false)
  expect(waits('wsl:Ubuntu', false, false, '/home/dev/repo')).toBe(false)
  for (const route of ['ssh:ssh-1', 'tailnet:c1']) {
    expect(waits(route, true, false)).toBe(true)
    expect(waits(route, true, true)).toBe(false)
  }
  expect(waits(null, false, false)).toBe(false)
})

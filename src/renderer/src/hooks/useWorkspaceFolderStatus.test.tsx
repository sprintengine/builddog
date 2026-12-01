// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { create } from 'zustand'

import type { ChatView } from '../../../shared/chat-views'
import { ownChatKey, ownChatView } from '../../../shared/chat-views.test-helper'

type FakeWorkspace = { id: string; folderPath: string; worktree: { branch: string; reclaimedAt?: number } }
// A window's chats are views by key (`windowChatViews.ts`): what is in front
// is a view key, read back to its record.
type FakeWindow = { chats: string[]; activeChat: string | null }
type FakeState = {
  workspaces: FakeWorkspace[]
  chatViews: ChatView[]
  activeChat: string | null
  workspaceWindows: FakeWindow[]
  setFolderMissing: (id: string, missing: boolean) => void
}

const VIEWS = ['rested', 'other', 'another'].map((id) => ownChatView(id))
const showing = (id: string): FakeWindow => ({ chats: [ownChatKey(id)], activeChat: ownChatKey(id) })

const store = create<FakeState>(() => ({
  workspaces: [],
  chatViews: VIEWS,
  activeChat: null,
  workspaceWindows: [],
  setFolderMissing: () => {},
}))
const ensureChatWorktree = vi.fn(async (_workspaceId: string) => true)

vi.mock('../store/workspaceStore', () => ({ useWorkspaceStore: store }))
vi.mock('../utils/chatWorktreeRestore', () => ({
  ensureChatWorktree: (workspaceId: string) => ensureChatWorktree(workspaceId),
}))

const { useWorkspaceFolderStatus } = await import('./useWorkspaceFolderStatus')

const FOLDER = '/Users/dev/.sprintengine-worktrees/app/rested'
const checks: string[] = []
const originalApi = (window as { api?: unknown }).api

function Probe() {
  useWorkspaceFolderStatus('rested')
  return null
}

async function mounted(): Promise<() => Promise<void>> {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as { api?: unknown }).api = {
    checkWorkspaceFolder: async (path: string) => {
      checks.push(path)
      return { ok: true, status: 'ready', path, checkedPath: path }
    },
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  return () => act(async () => root.unmount())
}

function stamp(reclaimedAt: number | undefined): void {
  store.setState((state) => ({
    workspaces: state.workspaces.map((workspace) => ({
      ...workspace,
      worktree: { branch: workspace.worktree.branch, ...(reclaimedAt === undefined ? {} : { reclaimedAt }) },
    })),
  }))
}

afterEach(() => {
  ;(window as { api?: unknown }).api = originalApi
  ensureChatWorktree.mockClear()
  checks.length = 0
})

test('a mark arriving while the chat is open brings the worktree back and looks at the folder again', async () => {
  store.setState({
    workspaces: [{ id: 'rested', folderPath: FOLDER, worktree: { branch: 'agent/rested' } }],
    activeChat: ownChatKey('rested'),
    workspaceWindows: [],
  })
  const unmount = await mounted()
  expect(ensureChatWorktree).toHaveBeenCalledTimes(1)
  expect(checks).toEqual([FOLDER])

  await act(async () => stamp(7))
  expect(ensureChatWorktree).toHaveBeenCalledTimes(2)
  expect(checks).toEqual([FOLDER, FOLDER])
  await unmount()
})

test('a chat kept mounted behind another looks again at its folder, but brings the worktree back only once opened', async () => {
  store.setState({
    workspaces: [{ id: 'rested', folderPath: FOLDER, worktree: { branch: 'agent/rested' } }],
    activeChat: ownChatKey('other'),
    workspaceWindows: [showing('another')],
  })
  const unmount = await mounted()
  expect(ensureChatWorktree).toHaveBeenCalledTimes(1)

  await act(async () => stamp(7))
  expect(ensureChatWorktree).toHaveBeenCalledTimes(1)
  expect(checks).toEqual([FOLDER, FOLDER])

  // Opened in a second window.
  await act(async () => store.setState({ workspaceWindows: [showing('rested')] }))
  expect(ensureChatWorktree).toHaveBeenCalledTimes(2)
  expect(ensureChatWorktree).toHaveBeenLastCalledWith('rested')
  expect(checks).toHaveLength(3)
  await unmount()
})

test('a worktree that could not be brought back reads as missing, even with something at its path', async () => {
  const missing: boolean[] = []
  store.setState({
    workspaces: [{ id: 'rested', folderPath: FOLDER, worktree: { branch: 'agent/rested', reclaimedAt: 7 } }],
    activeChat: ownChatKey('rested'),
    workspaceWindows: [],
    setFolderMissing: (_id, value) => missing.push(value),
  })
  // The pool gave the chat's slot to another chat: the path is there, the worktree is not.
  ensureChatWorktree.mockResolvedValueOnce(false)
  const unmount = await mounted()
  expect(ensureChatWorktree).toHaveBeenCalledTimes(1)
  expect(checks).toEqual([])
  expect(missing.at(-1)).toBe(true)
  await unmount()
  store.setState({ setFolderMissing: () => {} })
})

// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { conversationAgentRuntimePatch, defaultAgent, type AgentState } from '../../../../shared/agent-state'
import type { Workspace } from '../../../../shared/workspace'
import { useWorkspaceStore } from '../../store/workspaceStore'
import type { TurnCheckpointReader } from './turnScopes'
import { turnChatOf, useChatTurnReader, type TurnChat } from './useChatTurnReader'

const ROOT = '/Users/dev/projects/parser-kit'
// The git top level of each folder that a chat works in.
const TOP_LEVELS: Record<string, string> = {
  [ROOT]: ROOT,
  [`${ROOT}/packages/web`]: ROOT,
  '/Users/dev/worktrees/parser-kit-1': '/Users/dev/worktrees/parser-kit-1',
}
const asked: Array<{ agentId: string; workspaceRoot: string }> = []
vi.mock('../panels/agentChat/environmentChat', () => ({
  conversationTransportOfKey: () => ({
    services: { files: { repoRoot: async (folder: string) => TOP_LEVELS[folder] ?? null } },
    conversationDiff: async ({ key }: { key: { agentId: string; workspaceRoot: string } }) => {
      asked.push({ agentId: key.agentId, workspaceRoot: key.workspaceRoot })
      return { ok: true, turns: [], diff: { submodulesExcluded: true, files: [] } }
    },
    turnDiff: async () => ({ ok: true, diff: { submodulesExcluded: true, files: [] } }),
  }),
}))

const chat = (id: string, patch: Partial<AgentState> = {}): AgentState => ({
  ...defaultAgent(id),
  ...conversationAgentRuntimePatch('opencode', 'model'),
  ...patch,
})
const worktree = (cwd: string): Partial<AgentState> => ({
  execution: { ...defaultAgent('x').execution, mode: 'worktree', cwd },
})

let root: Root | null = null
let reader: TurnCheckpointReader | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  asked.length = 0
})

async function readerFor(workspace: Partial<Workspace>, repoRoot: string, named: TurnChat | null) {
  useWorkspaceStore.setState({
    workspaces: [{ ...useWorkspaceStore.getState().workspaces[0], id: 'ws-1', ...workspace } as Workspace],
  })
  function Probe() {
    reader = useChatTurnReader('ws-1', repoRoot, named)
    return null
  }
  root = createRoot(document.createElement('div'))
  await act(async () => root!.render(createElement(Probe)))
  return reader
}

test('a turn card names its chat, and the diff reads that chat even when another one worked there last', async () => {
  // A sub-agent in its own worktree, which the workspace's own chat would never be.
  const agents = {
    'chat-a': chat('chat-a'),
    'chat-b': chat('chat-b'),
    'sub-1': chat('sub-1', {
      subagentOf: { agentId: 'chat-a', startedAt: 1 },
      ...worktree('/Users/dev/worktrees/parser-kit-1'),
    }),
  }
  const named = { agentId: 'sub-1', workspaceRoot: '/Users/dev/worktrees/parser-kit-1' }
  const read = await readerFor({ folderPath: ROOT, agents, lastActiveAgentId: 'chat-b' }, named.workspaceRoot, named)
  expect((await read!.conversation()).ok).toBe(true)
  expect(asked).toEqual([named])
})

test('a plain Diff tab finds the workspace’s chat, and offers it when its folder is in the repository', async () => {
  // A chat that works in a subfolder of the repository.
  const subfolder = { 'chat-a': chat('chat-a') }
  const read = await readerFor({ folderPath: `${ROOT}/packages/web`, agents: subfolder }, ROOT, null)
  expect((await read!.conversation()).ok).toBe(true)
  expect(asked).toEqual([{ agentId: 'chat-a', workspaceRoot: `${ROOT}/packages/web` }])

  // A chat in its own worktree, for a diff of the main checkout, has no turns there.
  asked.length = 0
  await act(async () => root?.unmount())
  const inWorktree = { 'chat-a': chat('chat-a', worktree('/Users/dev/worktrees/parser-kit-1')) }
  const other = await readerFor({ folderPath: ROOT, agents: inWorktree }, ROOT, null)
  expect((await other!.conversation()).ok).toBe(false)
  expect(asked).toEqual([])
})

test('a Diff tab opened from the pane’s menu in a subfolder workspace offers the chat’s turns', async () => {
  // The tab reads the workspace's own folder, a subfolder of the repository, as the chat does.
  const subfolder = `${ROOT}/packages/web`
  const read = await readerFor({ folderPath: subfolder, agents: { 'chat-a': chat('chat-a') } }, subfolder, null)
  expect((await read!.conversation()).ok).toBe(true)
  expect(asked).toEqual([{ agentId: 'chat-a', workspaceRoot: subfolder }])
})

test('the workspace’s chat is its one conversation, or with several the one that last worked there', () => {
  const one = { 'chat-1': chat('chat-1'), terminal: defaultAgent('terminal') }
  expect(turnChatOf({ folderPath: ROOT, agents: one, lastActiveAgentId: 'terminal' })).toEqual({
    agentId: 'chat-1',
    workspaceRoot: ROOT,
  })
  const several = { 'chat-1': chat('chat-1'), 'chat-2': chat('chat-2') }
  expect(turnChatOf({ folderPath: ROOT, agents: several, lastActiveAgentId: 'chat-2' })?.agentId).toBe('chat-2')
  expect(turnChatOf({ folderPath: ROOT, agents: several, lastActiveAgentId: null })).toBeNull()
})

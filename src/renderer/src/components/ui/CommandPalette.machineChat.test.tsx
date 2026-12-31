// @vitest-environment jsdom
//
// The palette over a chat on another machine, which has no record here: Go to
// file and Search in files look on that chat's own machine, in its folder, and
// the rows for its Files, editor and Git are the ones a chat of this
// computer's has. The machine's list is a stand-in here.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { WorkspaceId, WorkspaceWindowId } from '../../../../shared/workspace'
import type { ModuleCommandContext } from '../../commands/types'
import type { CommandAvailabilityContext } from '../../commands/availability'

const ENVIRONMENT = 'env-far-00000000000000001'
const listed = vi.hoisted(() => ({ folderPath: '' }))
vi.mock('../../studio/environmentChats', async (original) => ({
  ...(await original<typeof import('../../studio/environmentChats')>()),
  environmentChatSourceFor: () => ({
    snapshot: snapshotOfList,
    welcome: () => null,
    subscribe: () => () => undefined,
    watchOpen: () => () => undefined,
  }),
}))
function snapshotOfList() {
  return { rows: { browse: { workspaces: [{ id: 'far-chat', folderPath: listed.folderPath }] } } }
}

import { useWorkspaceStore } from '../../store/workspaceStore'
import CommandPalette from './CommandPalette'

const searchFiles = vi.fn()
const searchContent = vi.fn()
const onRunCommand = vi.fn(() => true)
const onStartChatWith = vi.fn()
let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  searchFiles.mockImplementation(async (folder: string) => ({
    ok: true,
    results: [{ path: `${folder}/src/login.ts`, name: 'login.ts' }],
    engine: 'ripgrep',
  }))
  searchContent.mockImplementation(async (folder: string) => ({
    ok: true,
    results: [
      {
        path: `${folder}/src/login.ts`,
        name: 'login.ts',
        lineNumber: 3,
        column: 1,
        lineText: 'login here',
        matchText: 'login',
      },
    ],
    engine: 'ripgrep',
  }))
  Object.assign(window, {
    api: { platform: 'win32', searchFiles, searchContent, cancelContentSearch: async () => {} },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function openOver(route: string, folderPath: string, scope: 'all' | 'files' | 'text') {
  listed.folderPath = folderPath
  const key = `${ENVIRONMENT}:far-chat`
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [
      {
        key,
        chatId: 'far-chat',
        route,
        environmentId: ENVIRONMENT,
        workspaceId: null,
        layout: { global: {}, borders: [], layout: { type: 'row', children: [] } },
      },
    ],
  } as never)
  await act(async () =>
    root.render(
      <CommandPalette
        onClose={() => {}}
        onRunCommand={onRunCommand}
        onStartChatWith={onStartChatWith}
        onOpenRemoteConnections={() => {}}
        onSelectWorkspace={() => {}}
        workspaceWindowId={'window-1' as WorkspaceWindowId}
        workspaces={[]}
        activeWorkspaceId={key as WorkspaceId}
        activeScopes={['workspace']}
        commandAvailability={{ activeWorkspace: true } as unknown as CommandAvailabilityContext}
        moduleCommandContext={{} as ModuleCommandContext}
        initialScope={scope}
      />,
    ),
  )
}

async function type(text: string) {
  const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  return Array.from(host.querySelectorAll('[role="option"]')).map((row) => row.textContent ?? '')
}

const MACHINES = [
  ['wsl:Ubuntu', '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app', '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'],
  ['ssh:box1', '/home/dev/app', 'ssh://box1/home/dev/app'],
  ['tailnet:pair-1', '/Users/dev/app', 'paired://pair-1/Users/dev/app'],
] as const

test.each(MACHINES)('a file is found by its name in the folder of a chat on %s', async (route, folder, asked) => {
  await openOver(route, folder, 'files')
  const rows = await type('login')
  expect(searchFiles.mock.calls.at(-1)?.[0]).toBe(asked)
  expect(rows.some((row) => row.includes('login.ts'))).toBe(true)
})

test.each(MACHINES)('text is found in the files of a chat on %s', async (route, folder, asked) => {
  await openOver(route, folder, 'text')
  const rows = await type('login')
  expect(searchContent.mock.calls.at(-1)?.[0]).toBe(asked)
  expect(rows.some((row) => row.includes('login here'))).toBe(true)
})

test('the rows for a chat are there for one on another machine, and name its project', async () => {
  await openOver('ssh:box1', '/home/dev/app', 'all')
  for (const [query, label] of [
    ['go to file', 'Go to file'],
    ['toggle file explorer', 'Toggle file explorer'],
    ['toggle code editor', 'Toggle code editor'],
    ['toggle git panel', 'Toggle git panel'],
    ['worktrees', 'worktrees'],
    ['new chat', 'app'],
  ]) {
    const rows = await type(query)
    expect(
      rows.some((row) => row.toLowerCase().includes(label.toLowerCase())),
      `${query}: ${rows.join(' | ')}`,
    ).toBe(true)
  }
})

test("the Git row names the chat's folder as its own machine spells it", async () => {
  await openOver('tailnet:pair-1', '/Users/dev/app', 'all')
  const git = (await type('worktrees')).find((row) => row.includes('/Users/dev/app'))
  expect(git).toBeDefined()
  expect(git).not.toContain('paired://')
})

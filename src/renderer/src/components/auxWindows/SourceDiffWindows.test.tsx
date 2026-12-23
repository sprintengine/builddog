// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'

// The diff that is read once: one edit of an agent's tool call. It is the diff
// viewer on a source of its own.

const asked = vi.hoisted(() => ({
  local: [] as unknown[],
  far: [] as unknown[],
}))

vi.mock('../../studio/environmentStudio', async (original) => ({
  ...(await original<typeof import('../../studio/environmentStudio')>()),
  withEnvironmentStudio: async (
    target: unknown,
    work: (client: { conversations: { toolDetail: (ref: unknown, id: string) => unknown } }) => Promise<unknown>,
  ) =>
    work({
      conversations: {
        toolDetail: async (ref, id) => {
          asked.far.push({ target, ref, id })
          return { ok: true, detail: { input: EDIT_INPUT } }
        },
      },
    }),
}))
vi.mock('../panels/agentChat/environmentChat', () => ({
  conversationTransportOfKey: () => ({
    toolDetail: async (input: unknown) => {
      asked.local.push(input)
      return { ok: true, detail: { input: EDIT_INPUT } }
    },
  }),
}))
vi.mock('../editor/MonacoEditor', () => ({
  DiffEditor: (props: { original: string; modified: string }) => (
    <div data-diff-editor="" data-original={props.original} data-modified={props.modified} />
  ),
}))
vi.mock('./RibbonDiffEditor', () => ({
  RibbonDiffEditor: (props: { original: string; modified: string }) => (
    <div data-diff-editor="" data-original={props.original} data-modified={props.modified} />
  ),
}))
vi.mock('./DiffChatToolbar', () => ({ DiffChatToolbar: () => null }))

const EDIT_INPUT = { path: '/Users/dev/app/src/lexer.ts', old_string: 'let a = 1\n', new_string: 'let a = 2\n' }

const { EditDiffWindow } = await import('./SourceDiffWindows')

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, { api: { platform: 'darwin' } })
  asked.local = []
  asked.far = []
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = (element: React.ReactNode) =>
  act(async () => root.render(<ConfirmDialogProvider>{element}</ConfirmDialogProvider>))
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
const editor = () => host.querySelector<HTMLElement>('[data-diff-editor]')
const titles = () => [...host.querySelectorAll('[title]')].map((element) => element.textContent)

test('the window is named after the edited file', async () => {
  await show(<EditDiffWindow request={JSON.stringify(EDIT)} />)
  await settle()
  expect(document.title).toBe(copy.auxWindows.editDiffSource.title('lexer.ts'))
})

const EDIT = {
  key: { workspaceId: 'ws-1', workspaceRoot: '/Users/dev/app', agentId: 'agent-1' },
  toolUseId: 'tool-1',
  editIndex: 0,
  path: '/Users/dev/app/src/lexer.ts',
}

test("an edit shows its two texts as one file, read from the chat's own Studio", async () => {
  await show(<EditDiffWindow request={JSON.stringify(EDIT)} />)
  await settle()
  expect(asked.local).toEqual([{ ...EDIT.key, toolUseId: 'tool-1' }])
  expect(editor()?.dataset.original).toBe('let a = 1')
  expect(editor()?.dataset.modified).toBe('let a = 2')
  expect(titles()).toEqual([
    `${copy.auxWindows.editDiffSource.before}src/lexer.ts`,
    `${copy.auxWindows.editDiffSource.after}src/lexer.ts`,
  ])
})

test('an edit of a chat on another machine is read from that machine, by its ids there', async () => {
  const far = { route: 'tailnet:pairing-1', name: 'build-box', workspaceId: 'ws-there', agentId: 'agent-1' }
  await show(<EditDiffWindow request={JSON.stringify({ ...EDIT, far })} />)
  await settle()
  expect(asked.local).toEqual([])
  expect(asked.far).toEqual([
    {
      target: { route: 'tailnet:pairing-1', name: 'build-box' },
      ref: { workspaceId: 'ws-there', agentId: 'agent-1' },
      id: 'tool-1',
    },
  ])
  expect(editor()?.dataset.modified).toBe('let a = 2')
})

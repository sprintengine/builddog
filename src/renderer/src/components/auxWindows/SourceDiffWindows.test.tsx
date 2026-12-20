// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'

// The two diffs that are read once: a synced setup beside the same setup on a
// paired machine, and one edit of an agent's tool call. Each is the diff
// viewer on a source of its own.

/** Sync on this machine, as it says the setup stands with build-box. */
const syncState = vi.hoisted(
  () =>
    ({ waiting, version, same = false }: { waiting: boolean; version: number; same?: boolean }) => ({
      enabled: true,
      available: true,
      items: [
        {
          item: 'setup:claude-code',
          runtime: 'claude-code',
          version: { n: version },
          peers: [{ machineName: 'build-box', same, newer: false, ...(waiting ? { waiting: 'conflict' } : {}) }],
        },
      ],
    }),
)

const asked = vi.hoisted(() => ({
  sync: null as unknown,
  deliver: null as null | ((state: unknown) => void),
  compares: 0,
  settled: [] as unknown[],
  local: [] as unknown[],
  far: [] as unknown[],
}))

vi.mock('../../studio/environmentStudio', async (original) => ({
  ...(await original<typeof import('../../studio/environmentStudio')>()),
  holdEnvironmentStudio: () => ({
    client: Promise.resolve({
      request: async () => {
        asked.compares += 1
        const peer = (asked.sync as ReturnType<typeof syncState>).items[0]!.peers[0]!
        const version = (asked.sync as ReturnType<typeof syncState>).items[0]!.version.n
        return peer.same || version === 2
          ? { files: [] }
          : {
              files: [{ path: 'CLAUDE.md', mine: `mine ${asked.compares}\n`, theirs: 'theirs\n' }],
              theirs: 'checksum-b',
            }
      },
    }),
    release: () => undefined,
  }),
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
vi.mock('../../studio/agentSync', () => ({
  holdAgentSync: () => ({
    canSettle: async () => true,
    read: async () => asked.sync,
    follow: (deliver: (state: unknown) => void) => {
      asked.deliver = deliver
      return () => undefined
    },
    settle: async (answer: { keep: string }) => {
      asked.settled.push(answer)
      // Keeping this machine's setup only records the answer. Taking the other's takes it now.
      asked.sync = syncState({ waiting: false, version: answer.keep === 'theirs' ? 2 : 1 })
      return asked.sync
    },
    release: () => undefined,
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
vi.mock('../../hooks/useMachineIdentity', () => ({
  usePairedMachineName: (name: string | null) => (name ? `named ${name}` : ''),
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

const { SetupCompareDiffWindow, EditDiffWindow } = await import('./SourceDiffWindows')

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, { api: { platform: 'darwin' } })
  asked.compares = 0
  asked.sync = syncState({ waiting: true, version: 1 })
  asked.deliver = null
  asked.settled = []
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
const button = (label: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === label)

const COMPARE = JSON.stringify({
  target: { route: 'local', name: '' },
  item: 'setup:claude-code',
  machineName: 'build-box',
})

test("the setup compare shows this machine's setup on the left and the paired machine's on the right", async () => {
  await show(<SetupCompareDiffWindow request={COMPARE} nonce={0} />)
  await settle()
  expect(editor()?.dataset.original).toBe('mine 1\n')
  expect(editor()?.dataset.modified).toBe('theirs\n')
  expect(titles()).toContain(`${copy.auxWindows.setupCompareSource.thisMachine}CLAUDE.md`)
  expect(titles()).toContain('named build-boxCLAUDE.md')

  // A second press of Compare sends the same request again, and both sides are read again.
  await show(<SetupCompareDiffWindow request={COMPARE} nonce={1} />)
  await settle()
  expect(asked.compares).toBe(2)
  expect(editor()?.dataset.original).toBe('mine 2\n')
})

test('an answer takes the two buttons away at once, and both sides are read again once a setup moves', async () => {
  await show(<SetupCompareDiffWindow request={COMPARE} nonce={0} />)
  await settle()
  expect(asked.compares).toBe(1)
  await act(async () => button(copy.auxWindows.diffViewer.acceptLeft)!.click())
  await settle()
  expect(asked.settled).toEqual([
    { item: 'setup:claude-code', machineName: 'build-box', keep: 'mine', compared: 'checksum-b' },
  ])
  // The answer is recorded here, and the other machine takes it when it next asks. Until then the
  // diff stays as it was, with no answer left to give.
  expect(asked.compares).toBe(1)
  expect(editor()?.dataset.original).toBe('mine 1\n')
  expect(button(copy.auxWindows.diffViewer.acceptLeft)).toBeUndefined()
  expect(button(copy.auxWindows.diffViewer.acceptRight)).toBeUndefined()

  // The other machine took this one's setup, and sync says that the two are the same now.
  asked.sync = syncState({ waiting: false, version: 1, same: true })
  await act(async () => asked.deliver!(asked.sync))
  await settle()
  expect(asked.compares).toBe(2)
  expect(editor()).toBeNull()
  expect(host.textContent).toContain(copy.auxWindows.diffViewer.noChangedFiles)
})

test('Accept Right takes the other machine’s setup, and both sides are read again at once', async () => {
  await show(<SetupCompareDiffWindow request={COMPARE} nonce={0} />)
  await settle()
  await act(async () => button(copy.auxWindows.diffViewer.acceptRight)!.click())
  await settle()
  expect(asked.settled).toEqual([
    { item: 'setup:claude-code', machineName: 'build-box', keep: 'theirs', compared: 'checksum-b' },
  ])
  expect(asked.compares).toBe(2)
  expect(editor()).toBeNull()
  expect(button(copy.auxWindows.diffViewer.acceptRight)).toBeUndefined()
})

test("each source names its window: the setup that is compared, and the edited file's name", async () => {
  await show(<SetupCompareDiffWindow request={COMPARE} nonce={0} />)
  await settle()
  expect(document.title).toBe(copy.auxWindows.setupCompareSource.title(agentSyncRuntimeName('claude-code')))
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
  expect(button(copy.auxWindows.diffViewer.acceptLeft)).toBeUndefined()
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

// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BranchStepsSnapshot, GitStatusSnapshot } from '../../../../shared/electron-api'
import type { DiffSource } from './diffSource'
import type { DiffSourceReading, DiffViewerSource } from './diffViewerSource'
import { useGitDiffSource, type GitDiffSourceInput } from './gitDiffSource'
import { usePairedDiffSource } from './pairedDiffSource'
import { turnTime, type TurnCheckpointReader } from './turnScopes'

// This computer's checkout and a paired machine's chat, as the two diff
// sources that the viewer's hosts open. Each gives the same files that the
// viewer listed before it took a source, and offers only what it can do: the
// paired chat has no folder here, so it offers nothing that writes or opens
// one.

const ROOT = '/Users/dev/app'

const STATUS = {
  repoRoot: ROOT,
  files: {
    [`${ROOT}/src/b.ts`]: {
      path: `${ROOT}/src/b.ts`,
      relativePath: 'src/b.ts',
      status: 'modified',
      staged: true,
      unstaged: true,
    },
    [`${ROOT}/a.md`]: { path: `${ROOT}/a.md`, relativePath: 'a.md', status: 'new', staged: true, unstaged: false },
    [`${ROOT}/c.ts`]: { path: `${ROOT}/c.ts`, relativePath: 'c.ts', status: 'deleted', staged: false, unstaged: true },
    [`${ROOT}/x.ts`]: {
      path: `${ROOT}/x.ts`,
      relativePath: 'x.ts',
      status: 'conflicted',
      staged: false,
      unstaged: true,
    },
  },
} as unknown as GitStatusSnapshot

vi.mock('../../hooks/useGitStatus', async (original) => ({
  ...(await original<typeof import('../../hooks/useGitStatus')>()),
  useGitStatus: () => ({
    repoRoot: ROOT,
    status: STATUS,
    directoryStatus: {},
    repoState: 'ready',
    errorMessage: null,
    refresh: async () => undefined,
  }),
  useGitTreeRevision: () => 3,
}))

const SNAPSHOT: BranchStepsSnapshot = {
  branch: 'feature/calendar',
  baseOid: 'b'.repeat(40),
  scope: 'worktree',
  steps: [{ hash: 'c'.repeat(40), shortHash: 'ccccccc', subject: 'Count the weeks', authoredAt: 1, isMerge: false }],
  hasUncommitted: true,
}
const STEP_DIFF = {
  files: [
    { path: 'src/calendar.ts', status: 'modified' as const, additions: 1, deletions: 0 },
    { path: 'notes.md', status: 'new' as const, additions: 1, deletions: 0 },
  ],
  additions: 2,
  deletions: 0,
}

let source: DiffSource | null = null
let root: Root | null = null

function GitProbe(props: { input: GitDiffSourceInput }) {
  source = useGitDiffSource(props.input)
  return null
}

function PairedProbe(props: { paired: DiffViewerSource }) {
  source = usePairedDiffSource(props.paired, {
    branchSteps: true,
    focusStep: null,
    revealKey: null,
    keptStep: null,
  })
  return null
}

async function mount(element: ReturnType<typeof createElement>) {
  root = createRoot(document.createElement('div'))
  await act(async () => root!.render(element))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
}

const gitInput = (patch: Partial<GitDiffSourceInput> = {}): GitDiffSourceInput => ({
  repoRoot: ROOT,
  changelistId: null,
  branchSteps: false,
  focusStep: null,
  revealKey: null,
  keptStep: null,
  workspaceId: 'ws-1',
  focusPath: null,
  focusKind: null,
  ...patch,
})

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, {
    api: {
      platform: 'darwin',
      getBranchSteps: vi.fn(async () => SNAPSHOT),
      getBranchStepDiff: vi.fn(async () => STEP_DIFF),
    },
  })
  source = null
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  delete (window as { api?: unknown }).api
})

test('the working tree lists the staged files and then the unstaged ones, without conflicts', async () => {
  await mount(createElement(GitProbe, { input: gitInput() }))
  expect(source!.files).toEqual([
    { path: `${ROOT}/a.md`, relativePath: 'a.md', status: 'new', kind: 'staged' },
    { path: `${ROOT}/src/b.ts`, relativePath: 'src/b.ts', status: 'modified', kind: 'staged' },
    { path: `${ROOT}/c.ts`, relativePath: 'c.ts', status: 'deleted', kind: 'unstaged' },
    { path: `${ROOT}/src/b.ts`, relativePath: 'src/b.ts', status: 'modified', kind: 'unstaged' },
  ])
  expect(source!.root).toBe(ROOT)
  expect(source!.revision).toBe(3)
  expect(source!.sides(source!.files[0]!)).toEqual({ base: 'New file', current: 'Ticked for the commit' })
  // This computer's checkout offers everything but the scopes, which the window does not ask for.
  expect(source!.scopes).toBeUndefined()
  expect(source!.changelists).toBeUndefined()
  expect(source!.include).toBeDefined()
  expect(source!.viewed?.complete).toBe(true)
  expect(source!.tours).toBe(true)
  expect(source!.openInEditor).toBe(true)
  expect(source!.showInApp).toBeDefined()
})

const SCOPE_GROUPS = [
  {
    label: 'What to compare',
    items: [
      { id: 'uncommitted', label: 'Uncommitted' },
      { id: 'span', label: 'All commits', hint: '1' },
    ],
  },
  {
    label: 'Commits',
    items: [
      {
        kind: 'flyout',
        id: 'commits',
        label: 'Commit',
        scopes: [{ id: `commit:${'c'.repeat(40)}`, label: 'Count the weeks', hint: 'ccccccc' }],
      },
    ],
  },
]

test('the branch opens on what is not committed yet, and offers the whole branch and each commit', async () => {
  await mount(createElement(GitProbe, { input: gitInput({ branchSteps: true, workspaceId: null }) }))
  const uncommitted = { kind: 'uncommitted' }
  expect(source!.files).toEqual([
    {
      path: `${ROOT}/src/calendar.ts`,
      relativePath: 'src/calendar.ts',
      status: 'modified',
      kind: 'branch',
      originalRev: 'HEAD',
      modifiedRev: 'worktree',
      additions: 1,
      deletions: 0,
      selection: uncommitted,
      againstHead: true,
    },
    {
      path: `${ROOT}/notes.md`,
      relativePath: 'notes.md',
      status: 'new',
      kind: 'branch',
      originalRev: null,
      modifiedRev: 'worktree',
      additions: 1,
      deletions: 0,
      selection: uncommitted,
      againstHead: true,
    },
  ])
  expect(source!.scopes?.groups).toEqual(SCOPE_GROUPS)
  expect(source!.scopes?.selected).toBe('uncommitted')
  expect(source!.scopes?.initial).toBe('uncommitted')
  expect(source!.scopes?.showsWorktree).toBe(true)
  // Choosing a commit reads that commit's files.
  await act(async () => source!.scopes!.select(`commit:${'c'.repeat(40)}`))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(source!.scopes?.selected).toBe(`commit:${'c'.repeat(40)}`)
  expect(source!.files[0]).toMatchObject({ originalRev: `${'c'.repeat(40)}^`, modifiedRev: 'c'.repeat(40) })
  expect(source!.viewed?.complete).toBe(false)
  // Without a workspace there is no Diff tab to hand the diff back to.
  expect(source!.showInApp).toBeUndefined()
})

test('a paired chat lists the same step’s files, read from its machine, and offers nothing that needs a folder here', async () => {
  let tell: ((reading: DiffSourceReading) => void) | null = null
  const reads: string[] = []
  const paired: DiffViewerSource = {
    root: 'paired:connection-1/far-workspace/far-chat',
    machineName: 'mac-mini',
    chatAgentId: 'far-chat',
    watch(listener) {
      tell = listener
      return () => {
        tell = null
      }
    },
    async stepDiff(selection) {
      reads.push(`diff:${selection.kind}`)
      return STEP_DIFF
    },
    async file(selection, path) {
      reads.push(`file:${selection.kind}:${path}`)
      return { original: { kind: 'absent' }, modified: { kind: 'content', content: 'first\n' } }
    },
  }
  await mount(createElement(PairedProbe, { paired }))
  expect(source!.state).toBe('loading')
  expect(source!.files).toEqual([])
  await act(async () => tell?.({ state: 'ready', revision: 'rev-1', snapshot: SNAPSHOT }))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

  const uncommitted = { kind: 'uncommitted' }
  expect(source!.files).toEqual([
    {
      path: `${paired.root}/src/calendar.ts`,
      relativePath: 'src/calendar.ts',
      status: 'modified',
      kind: 'branch',
      originalRev: 'HEAD',
      modifiedRev: 'worktree',
      additions: 1,
      deletions: 0,
      selection: uncommitted,
      againstHead: false,
    },
    {
      path: `${paired.root}/notes.md`,
      relativePath: 'notes.md',
      status: 'new',
      kind: 'branch',
      originalRev: null,
      modifiedRev: 'worktree',
      additions: 1,
      deletions: 0,
      selection: uncommitted,
      againstHead: false,
    },
  ])
  expect(source!.state).toBe('ready')
  expect(source!.root).toBe(paired.root)
  expect(source!.chatAgentId).toBe('far-chat')
  expect(await source!.read(source!.files[1]!)).toEqual({ state: 'ready', original: '', modified: 'first\n' })
  expect(reads).toEqual(['diff:uncommitted', 'file:uncommitted:notes.md'])
  expect(source!.scopes?.groups).toEqual(SCOPE_GROUPS)
  expect(source!.scopes?.selected).toBe('uncommitted')
  expect(source!.viewed).toBeDefined()
  expect(source!.include).toBeUndefined()
  expect(source!.changelists).toBeUndefined()
  expect(source!.tours).toBeUndefined()
  expect(source!.openInEditor).toBeUndefined()
  expect(source!.showInApp).toBeUndefined()

  await act(async () => tell?.({ state: 'error', message: 'mac-mini cannot be reached.' }))
  expect(source!.state).toBe('error')
  expect(source!.failure).toBe('mac-mini cannot be reached.')
})

// A chat whose agent changed files in two turns, as its checkpoints say. The
// person's messages are events 4 and 12 in its log.
const TURNS = [
  { turnSeq: 4, at: Date.UTC(2026, 11, 20, 9, 0) },
  { turnSeq: 12, at: Date.UTC(2026, 11, 20, 9, 30) },
]
function turnReader(): TurnCheckpointReader & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    async conversation(path) {
      reads.push(`conversation:${path ?? ''}`)
      return {
        ok: true,
        turns: TURNS,
        diff: {
          submodulesExcluded: true,
          files: [
            { path: 'src/a.ts', status: 'modified', addedLines: 2, removedLines: 1, binary: false },
            { path: 'notes.md', status: 'added', addedLines: 1, removedLines: 0, binary: false },
          ],
        },
        ...(path ? { original: 'before\n', modified: 'after\n' } : {}),
      }
    },
    async turn(turnSeq, path) {
      reads.push(`turn:${turnSeq}:${path ?? ''}`)
      return {
        ok: true,
        diff: {
          submodulesExcluded: true,
          files: [{ path: 'notes.md', status: 'added', addedLines: 1, removedLines: 0, binary: false }],
        },
        ...(path ? { original: '', modified: 'turn three\n' } : {}),
      }
    },
  }
}
const idsOf = (source: DiffSource) =>
  source.scopes!.groups.map((group) =>
    group.items.map((item) => ('kind' in item ? [item.id, item.scopes.map((scope) => scope.id)] : item.id)),
  )
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

test('a chat’s diff offers its turns beside the branch, and the turn card opens it on its own turn', async () => {
  const reader = turnReader()
  await mount(
    createElement(GitProbe, {
      input: gitInput({
        branchSteps: true,
        turns: reader,
        focusStep: { kind: 'turn', turnSeq: 12 },
        revealKey: 'turn-changes:12:1',
      }),
    }),
  )
  await settle()
  expect(idsOf(source!)).toEqual([
    ['uncommitted', 'conversation', 'latest-turn', 'span'],
    [
      ['turns', ['turn:12', 'turn:4']],
      ['commits', [`commit:${'c'.repeat(40)}`]],
    ],
  ])
  expect(source!.scopes?.selected).toBe('turn:12')
  expect(source!.scopes?.initial).toBe('turn:12')
  const flyout = source!.scopes!.groups[1]!.items[0]!
  // Each turn by when it started, newest first.
  expect('kind' in flyout && flyout.scopes.map((scope) => scope.label)).toEqual([
    turnTime(TURNS[1]!.at),
    turnTime(TURNS[0]!.at),
  ])
  expect(source!.files.map((file) => file.relativePath)).toEqual(['notes.md'])
  expect(source!.sides(source!.files[0]!)).toEqual({
    base: 'New file',
    current: `After the turn at ${turnTime(TURNS[1]!.at)}`,
  })
  expect(await source!.read(source!.files[0]!)).toEqual({ state: 'ready', original: '', modified: 'turn three\n' })

  // The whole conversation runs from before its first turn to after its last.
  await act(async () => source!.scopes!.select('conversation'))
  await settle()
  expect(source!.files.map((file) => file.relativePath)).toEqual(['notes.md', 'src/a.ts'])
  expect(source!.sides(source!.files[1]!)).toEqual({ base: 'Before the first turn', current: 'After the latest turn' })
  expect(await source!.read(source!.files[1]!)).toEqual({ state: 'ready', original: 'before\n', modified: 'after\n' })
  expect(reader.reads).toContain('conversation:src/a.ts')

  // And back to git's own scopes.
  await act(async () => source!.scopes!.select('uncommitted'))
  await settle()
  expect(source!.files.map((file) => file.kind)).toEqual(['branch', 'branch'])
})

test('a chat without checkpoints offers no turns, and a turn that was asked for opens on Uncommitted', async () => {
  const reader: TurnCheckpointReader = {
    conversation: async () => ({ ok: false, message: 'Not a git repository.' }),
    turn: async () => ({ ok: false, message: 'Not a git repository.' }),
  }
  await mount(
    createElement(GitProbe, {
      input: gitInput({ branchSteps: true, turns: reader, focusStep: { kind: 'turn', turnSeq: 2 }, revealKey: 'r' }),
    }),
  )
  await settle()
  expect(source!.scopes?.groups).toEqual(SCOPE_GROUPS)
  expect(source!.scopes?.selected).toBe('uncommitted')
  expect(source!.files.map((file) => file.relativePath)).toEqual(['src/calendar.ts', 'notes.md'])
})

test('a paired chat offers the same turns, read from its machine', async () => {
  const reader = turnReader()
  let tell: ((reading: DiffSourceReading) => void) | null = null
  const paired: DiffViewerSource = {
    root: 'paired:connection-1/far-workspace/far-chat',
    machineName: 'mac-mini',
    chatAgentId: 'far-chat',
    watch(listener) {
      tell = listener
      return () => {
        tell = null
      }
    },
    stepDiff: async () => STEP_DIFF,
    file: async () => ({ original: { kind: 'absent' }, modified: { kind: 'absent' } }),
    turns: reader,
  }
  await mount(createElement(PairedProbe, { paired }))
  await act(async () => tell?.({ state: 'ready', revision: 'rev-1', snapshot: SNAPSHOT }))
  await settle()
  expect(idsOf(source!)[0]).toEqual(['uncommitted', 'conversation', 'latest-turn', 'span'])
  await act(async () => source!.scopes!.select('latest-turn'))
  await settle()
  expect(source!.files.map((file) => file.path)).toEqual([`${paired.root}/notes.md`])
  expect(reader.reads).toContain('turn:12:')
})

test('a card from another chat opens on its own turn, though the tab still holds the first chat’s turns', async () => {
  const first = turnReader()
  await mount(
    createElement(GitProbe, {
      input: gitInput({ branchSteps: true, turns: first, focusStep: { kind: 'turn', turnSeq: 12 }, revealKey: 'a:12' }),
    }),
  )
  await settle()
  expect(source!.scopes?.selected).toBe('turn:12')

  // The second chat's turns arrive only after its card has asked for one of them.
  let answer: (() => void) | null = null
  const second: TurnCheckpointReader = {
    conversation: () =>
      new Promise((resolve) => {
        answer = () =>
          resolve({
            ok: true,
            turns: [{ turnSeq: 30, at: Date.UTC(2026, 11, 20, 10, 0) }],
            diff: { submodulesExcluded: true, files: [] },
          })
      }),
    turn: async () => ({
      ok: true,
      diff: {
        submodulesExcluded: true,
        files: [{ path: 'later.ts', status: 'added', addedLines: 1, removedLines: 0, binary: false }],
      },
    }),
  }
  await act(async () =>
    root!.render(
      createElement(GitProbe, {
        input: gitInput({
          branchSteps: true,
          turns: second,
          focusStep: { kind: 'turn', turnSeq: 30 },
          revealKey: 'b:30',
        }),
      }),
    ),
  )
  await settle()
  expect(source!.scopes?.selected).toBe('turn:30')
  await act(async () => answer?.())
  await settle()
  expect(source!.scopes?.selected).toBe('turn:30')
  expect(source!.files.map((file) => file.relativePath)).toEqual(['later.ts'])
})

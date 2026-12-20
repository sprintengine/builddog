// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BranchStepsSnapshot, GitStatusSnapshot } from '../../../../shared/electron-api'
import type { DiffSource } from './diffSource'
import type { DiffSourceReading, DiffViewerSource } from './diffViewerSource'
import { useGitDiffSource, type GitDiffSourceInput } from './gitDiffSource'
import { usePairedDiffSource } from './pairedDiffSource'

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
  expect(source!.sides(source!.files[0]!)).toEqual({ base: 'New file', current: 'Staged version' })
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

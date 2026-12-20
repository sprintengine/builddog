// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'
import type { DiffSource, DiffSourceScopes } from './diffSource'
import type { DiffFileItem } from './diffFileList'
import { DiffSourceViewer } from './DiffViewer'
import { isTurnItem, type TurnDiffItem } from './turnScopes'

// The viewer draws what its source offers. A source that is not a git
// checkout gives files, their two sides and the sides' names, and the viewer
// draws the diff with none of git's controls: no scopes, no changelists, no
// include boxes, no viewed marks, no tours and nothing that opens a folder.

vi.mock('../editor/MonacoEditor', () => ({
  DiffEditor: (props: { original: string; modified: string }) => (
    <div data-diff-editor="" data-original={props.original} data-modified={props.modified} />
  ),
}))
// Side by side is the ribbon editor, which draws the same two texts.
vi.mock('./RibbonDiffEditor', () => ({
  RibbonDiffEditor: (props: { original: string; modified: string }) => (
    <div data-diff-editor="" data-original={props.original} data-modified={props.modified} />
  ),
}))
vi.mock('./DiffChatToolbar', () => ({ DiffChatToolbar: () => null }))
// The include capability's hunk read is git's; what is tested here is which controls are drawn.
vi.mock('./useFileHunks', () => ({
  useFileHunks: () => ({ hunks: [], summary: null, override: null, error: null, toggle: () => undefined }),
}))

const WS = 'ws-source'
const labels = copy.auxWindows.diffViewer

const SETTINGS: DiffFileItem = {
  path: '/Users/dev/setup/settings.json',
  relativePath: 'settings.json',
  status: 'modified',
  kind: 'change',
  additions: 2,
  deletions: 1,
}
const HOOKS: DiffFileItem = {
  path: '/Users/dev/setup/hooks/stop.sh',
  relativePath: 'hooks/stop.sh',
  status: 'new',
  kind: 'change',
}

function plainSource(files: DiffFileItem[] = [SETTINGS, HOOKS]): DiffSource & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    root: '/Users/dev/setup',
    state: 'ready',
    failure: null,
    files,
    revision: 1,
    async read(file) {
      reads.push(file.relativePath)
      return file === SETTINGS
        ? { state: 'ready', original: '{ "a": 1 }\n', modified: '{ "a": 2 }\n' }
        : { state: 'ready', original: '', modified: 'echo done\n' }
    },
    sides: () => ({ base: 'This computer', current: 'build-box' }),
  }
}

let root: Root | null = null
let host: HTMLElement

async function render(source: DiffSource, variant: 'pane' | 'window' = 'pane') {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root!.render(
      <ConfirmDialogProvider>
        <DiffSourceViewer source={source} focusPath={null} focusKind={null} workspaceId={WS} variant={variant} />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
}

const editor = () => host.querySelector<HTMLElement>('[data-diff-editor]')
const checkboxes = () => host.querySelectorAll('input[type="checkbox"]')
const labelled = (label: string) => host.querySelector(`[aria-label="${label}"]`)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, { api: { platform: 'darwin' } })
  useWorkspaceStore.setState({
    workspaces: [{ id: WS, name: 'setup', folderPath: '/Users/dev/setup', agents: {} }] as never,
  })
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
})

test('a source with no git capabilities draws its diff and none of git’s controls', async () => {
  const source = plainSource()
  await render(source)

  expect(source.reads).toEqual(['settings.json'])
  expect(editor()?.dataset.original).toBe('{ "a": 1 }\n')
  expect(editor()?.dataset.modified).toBe('{ "a": 2 }\n')
  // The titles over the two sides: the source's names for them, and the file's path over each.
  const titles = [...host.querySelectorAll('[title="settings.json"]')].map((element) => element.textContent)
  expect(titles).toEqual(['This computersettings.json', 'build-boxsettings.json'])
  // The file arrows: the first file has no file before it.
  expect(labelled(labels.previousFileName)?.hasAttribute('disabled')).toBe(true)
  expect(labelled(labels.nextFileName)?.hasAttribute('disabled')).toBe(false)

  // No include box and no viewed mark: the band has no checkbox at all.
  expect(checkboxes()).toHaveLength(0)
  expect(labelled(copy.auxWindows.diffScopeFilter.whatToCompare)).toBeNull()
  expect(labelled(labels.showOneChangelist)).toBeNull()
  expect(labelled(labels.openInEditor)).toBeNull()
  expect(labelled('Tours')).toBeNull()
  expect(labelled(labels.showInTheApp)).toBeNull()
})

test('the same source draws each control once it offers that capability', async () => {
  const unstaged: DiffFileItem = { ...SETTINGS, kind: 'unstaged', additions: undefined, deletions: undefined }
  const source: DiffSource = {
    ...plainSource([unstaged]),
    read: async () => ({ state: 'ready', original: 'a\n', modified: 'b\n' }),
    scopes: {
      groups: [{ label: 'What to compare', items: [{ id: 'uncommitted', label: 'Uncommitted' }] }],
      selected: 'uncommitted',
      initial: 'uncommitted',
      select: () => undefined,
      note: null,
      loading: false,
      showsWorktree: true,
    },
    changelists: { lists: [], list: null, pending: false, missing: false, choose: () => undefined },
    include: {
      repoRoot: '/Users/dev/setup',
      status: null,
      directoryStatus: {},
      refresh: async () => undefined,
      setFile: async () => ({ ok: true }),
      setHunks: async () => ({ ok: true }),
    },
    viewed: { probe: async () => null, complete: true },
    openInEditor: true,
  }
  await render(source)

  expect(labelled(labels.includeInTheCommit('settings.json'))).not.toBeNull()
  expect(host.textContent).toContain(labels.viewed)
  expect(checkboxes()).toHaveLength(2)
  expect(labelled(copy.auxWindows.diffScopeFilter.whatToCompare)).not.toBeNull()
  expect(labelled(labels.showOneChangelist)).not.toBeNull()
  expect(labelled(labels.openInEditor)).not.toBeNull()
})

test('a source’s failure is drawn in its own words in place of the diff', async () => {
  await render({ ...plainSource(), state: 'error', failure: 'build-box cannot be reached.' })
  expect(host.textContent).toContain('build-box cannot be reached.')
  expect(editor()).toBeNull()
})

test('Escape in the file search clears it and leaves the window open; a second Escape closes it', async () => {
  const windowClose = vi.fn(async () => undefined)
  Object.assign(window, { api: { platform: 'darwin', windowClose } })
  await render(plainSource(), 'window')
  const search = host.querySelector<HTMLInputElement>(`input[aria-label="${labels.searchFiles}"]`)!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(search, 'hooks')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(search.value).toBe('hooks')

  const escape = () =>
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await act(async () => escape())
  expect(search.value).toBe('')
  expect(windowClose).not.toHaveBeenCalled()

  await act(async () => escape())
  expect(windowClose).toHaveBeenCalledTimes(1)
})

test('Accept Left and Accept Right are in the band only when the source supplies them, and say a refusal', async () => {
  const buttons = () =>
    [...host.querySelectorAll('button')].filter((button) => (button.textContent ?? '').startsWith('Accept'))
  await render(plainSource(), 'window')
  expect(buttons()).toHaveLength(0)
  act(() => root?.unmount())
  host.remove()

  const taken: string[] = []
  await render(
    {
      ...plainSource(),
      accept: {
        left: { label: labels.acceptLeft, run: async () => void taken.push('left') },
        right: {
          label: labels.acceptRight,
          run: async () => {
            taken.push('right')
            throw new Error('The other machine could not be reached.')
          },
        },
      },
    },
    'window',
  )
  expect(buttons().map((button) => button.textContent)).toEqual([labels.acceptLeft, labels.acceptRight])
  await act(async () => buttons()[0]!.click())
  expect(taken).toEqual(['left'])
  expect(host.textContent).not.toContain('could not be reached')
  await act(async () => buttons()[1]!.click())
  expect(taken).toEqual(['left', 'right'])
  expect(host.textContent).toContain('The other machine could not be reached.')
})

test('an SVG file is text, so its two sides are read and shown, while a picture is not read', async () => {
  const icon: DiffFileItem = {
    path: '/Users/dev/setup/icon.svg',
    relativePath: 'icon.svg',
    status: 'modified',
    kind: 'change',
  }
  const photo: DiffFileItem = {
    path: '/Users/dev/setup/photo.png',
    relativePath: 'photo.png',
    status: 'modified',
    kind: 'change',
  }
  const reads: string[] = []
  await render({
    ...plainSource([icon, photo]),
    async read(file) {
      reads.push(file.relativePath)
      return { state: 'ready', original: '<svg width="1"/>\n', modified: '<svg width="2"/>\n' }
    },
  })
  expect(editor()?.dataset.modified).toBe('<svg width="2"/>\n')
  await act(async () => (labelled(labels.nextFileName) as HTMLButtonElement).click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(reads).toEqual(['icon.svg'])
  expect(host.textContent).toContain(labels.binaryFileDiffNotShown)
})

test('moving from one turn scope to another reads the same file again, from the new scope’s snapshots', async () => {
  // A file that turn 2 changed from A to B and turn 3 from B to C.
  const latest: TurnDiffItem = {
    ...SETTINGS,
    binary: false,
    span: { kind: 'turn', turnSeq: 12, at: Date.UTC(2026, 11, 20, 9, 30) },
  } as TurnDiffItem
  const conversation: TurnDiffItem = {
    ...latest,
    span: { kind: 'conversation', first: 8, last: 12 },
  }
  const read = async (file: DiffFileItem) =>
    isTurnItem(file) && file.span.kind === 'conversation'
      ? { state: 'ready' as const, original: 'A\n', modified: 'C\n' }
      : { state: 'ready' as const, original: 'B\n', modified: 'C\n' }
  const sourceOf = (file: TurnDiffItem): DiffSource => ({ ...plainSource([file]), read })
  await render(sourceOf(latest))
  expect(editor()?.dataset.original).toBe('B\n')

  await act(async () =>
    root!.render(
      <ConfirmDialogProvider>
        <DiffSourceViewer
          source={sourceOf(conversation)}
          focusPath={null}
          focusKind={null}
          workspaceId={WS}
          variant="pane"
        />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(editor()?.dataset.original).toBe('A\n')
})

test('a turn’s card opened over Uncommitted lands on its file once the turn’s files arrive', async () => {
  const file = (relativePath: string): DiffFileItem => ({
    path: `/Users/dev/setup/${relativePath}`,
    relativePath,
    status: 'modified',
    kind: 'change',
  })
  const [notes, a, b] = [file('notes.md'), file('a.ts'), file('b.ts')]
  const scopes = (loading: boolean): DiffSourceScopes => ({
    groups: [],
    selected: loading ? 'turn:12' : 'uncommitted',
    initial: 'uncommitted',
    select: () => undefined,
    note: null,
    loading,
    showsWorktree: false,
  })
  const read = async (item: DiffFileItem) => ({
    state: 'ready' as const,
    original: '',
    modified: `${item.relativePath}\n`,
  })
  const sourceOf = (files: DiffFileItem[], loading: boolean): DiffSource => ({
    ...plainSource(files),
    read,
    scopes: scopes(loading),
  })
  const draw = (source: DiffSource, focusPath: string | null) =>
    act(async () => {
      root!.render(
        <ConfirmDialogProvider>
          <DiffSourceViewer source={source} focusPath={focusPath} focusKind={null} workspaceId={WS} variant="pane" />
        </ConfirmDialogProvider>,
      )
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

  // Open on Uncommitted, which does not hold b.ts.
  await render(sourceOf([notes], false))
  expect(editor()?.dataset.modified).toBe('notes.md\n')
  // The card asks for b.ts with its turn. The request comes first, while the
  // list is still Uncommitted's. Then the turn is read, and then its files come.
  await draw(sourceOf([notes], false), b.path)
  await draw(sourceOf([], true), b.path)
  await draw(sourceOf([a, b], false), b.path)
  expect(editor()?.dataset.modified).toBe('b.ts\n')
})

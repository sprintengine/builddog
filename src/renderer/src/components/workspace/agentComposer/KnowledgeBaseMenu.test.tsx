import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'

import type { KnowledgeBaseModel } from './KnowledgeBaseMenu'
import type { KnowledgeBaseState } from '../../../studio/knowledgeBases'

// "+" ▸ Knowledge base (owner ruling 2026-12-03): the row slides to the kinds,
// a kind to its choices, and clicking one sets it with no Save and closes the
// menu. New chat's chip opens the same pages at the kinds, with "Don't use a
// knowledge base". The model behind them is the machine's Studio's; here a
// stand-in, so the pages are what is tested.

const studio = vi.hoisted(() => ({
  read: vi.fn(),
  set: vi.fn(),
  list: vi.fn(),
}))
vi.mock('../../../studio/knowledgeBases', () => ({
  readKnowledgeBase: studio.read,
  setKnowledgeBase: studio.set,
  listKnowledgeRepositories: studio.list,
}))

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

let React: typeof import('react')
let createRoot: typeof import('react-dom/client').createRoot
let ComposerPlusMenu: typeof import('./ComposerPlusMenu').ComposerPlusMenu
let KnowledgeBaseChip: typeof import('./KnowledgeBaseChip').KnowledgeBaseChip
let useKnowledgeBase: typeof import('./KnowledgeBaseMenu').useKnowledgeBase
let folderListingOf: typeof import('./KnowledgeBaseMenu').folderListingOf

beforeAll(async () => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ ComposerPlusMenu } = await import('./ComposerPlusMenu'))
  ;({ KnowledgeBaseChip } = await import('./KnowledgeBaseChip'))
  ;({ useKnowledgeBase, folderListingOf } = await import('./KnowledgeBaseMenu'))
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
  vi.clearAllMocks()
})

const STATE: KnowledgeBaseState = {
  projectRoot: '/Users/dev/studio',
  knowledgeBase: { kind: 'folder', path: '/Users/dev/notes/studio-knowledge' },
  home: '/Users/dev',
  choices: {
    folders: ['/Users/dev/notes/studio-knowledge', '/Users/dev/Documents/research'],
    mcpServers: [{ id: 'docs-search', name: 'docs-search' }],
  },
}

function model(overrides: Partial<KnowledgeBaseModel> = {}, state: KnowledgeBaseState | null = STATE) {
  const set = vi.fn(async () => true)
  const load = vi.fn()
  const loadRepositories = vi.fn()
  const value: KnowledgeBaseModel = {
    where: { target: { route: 'local', name: 'this computer' }, folder: '/Users/dev/studio' },
    loaded: state ? { state: 'ready', value: state } : { state: 'idle' },
    repositories: {
      state: 'ready',
      repositories: [{ repository: 'acme/studio-knowledge' }, { repository: 'acme/handbook' }],
    },
    load,
    loadRepositories,
    set,
    chooseFolder: vi.fn(async () => '/Users/dev/picked'),
    ...overrides,
  }
  return value
}

function render(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  React.act(() => root.render(node))
  unmounts.push(() => {
    React.act(() => root.unmount())
    host.remove()
  })
  return host
}

const rows = () =>
  Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      '[data-sliding-menu-page][data-active="true"] [data-menu-item="true"]',
    ),
  )
const row = (text: string) => {
  const found = rows().find((entry) => entry.textContent?.includes(text))
  assert.ok(
    found,
    `a row "${text}" is in view (${rows()
      .map((entry) => entry.textContent)
      .join(' | ')})`,
  )
  return found
}
const activePage = () => document.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]')
const key = (name: string) => {
  const event = new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  React.act(() => {
    ;(document.activeElement ?? document.body).dispatchEvent(event)
  })
}
const type = (field: HTMLInputElement, text: string) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
  React.act(() => {
    setter.call(field, text)
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

function openPlus(knowledge: KnowledgeBaseModel) {
  const host = render(<ComposerPlusMenu placement="top-start" knowledge={knowledge} />)
  const plus = host.querySelector<HTMLButtonElement>('[data-composer-options="true"]')!
  React.act(() => plus.click())
  return plus
}

test('the "+" row says where the knowledge base is, and slides to the kinds', () => {
  const knowledge = model()
  openPlus(knowledge)
  expect(knowledge.load).toHaveBeenCalled()
  const knowledgeRow = row('Knowledge base')
  assert.match(knowledgeRow.textContent ?? '', /~\/notes\/studio-knowledge/u)
  React.act(() => knowledgeRow.click())
  assert.equal(activePage()?.getAttribute('aria-label'), 'Knowledge base')
  const labels = rows().map(
    (entry) => entry.getAttribute('aria-label') ?? entry.textContent?.replace(/~.*$/u, '').trim(),
  )
  assert.deepEqual(labels, [
    'Back',
    'FolderNotes or documents in a folder',
    'GitHub repositoryFiles in a repository',
    'MCP serverNotes or a wiki a server can read',
    "Don't use a knowledge base",
  ])
})

test('a folder is set by clicking it, and the menu closes with no Save', () => {
  const knowledge = model()
  const plus = openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('Folder').click())
  assert.equal(activePage()?.getAttribute('aria-label'), 'Folder')
  // The value in force is the checked row, written from ~.
  assert.equal(row('~/notes/studio-knowledge').getAttribute('aria-checked'), 'true')
  React.act(() => row('~/Documents/research').click())
  expect(knowledge.set).toHaveBeenCalledWith({ kind: 'folder', path: '/Users/dev/Documents/research' })
  assert.equal(document.querySelector('[role="menu"][aria-label="Options"]'), null)
  assert.equal(document.activeElement, plus)
})

test('"Choose a folder…" opens this computer’s dialog and sets what was picked', async () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('Folder').click())
  await React.act(async () => row('Choose a folder…').click())
  expect(knowledge.chooseFolder).toHaveBeenCalled()
  expect(knowledge.set).toHaveBeenCalledWith({ kind: 'folder', path: '/Users/dev/picked' })
})

test('another machine’s folders are listed by that machine, for its folder dialog', () => {
  const listed = {
    path: '/mnt/c',
    folders: [
      { name: 'notes', repository: true },
      { name: '.cache', repository: false },
    ],
    truncated: false,
  }
  const shown = folderListingOf(listed, {}, 'WSL: Ubuntu')
  assert.deepEqual(shown, {
    ok: true,
    path: '/mnt/c',
    parent: '/mnt',
    home: '',
    entries: [{ name: 'notes', path: '/mnt/c/notes', project: true, hint: null }],
    truncated: false,
  })
  const hidden = folderListingOf(listed, { showHidden: true }, 'WSL: Ubuntu')
  assert.equal(hidden.ok && hidden.entries.length, 2)
  const root = folderListingOf({ path: '/', folders: [{ name: 'mnt', repository: false }], truncated: false }, {}, 'm')
  assert.equal(root.ok && root.parent, null)
  assert.equal(root.ok && root.entries[0]!.path, '/mnt')
  const drive = folderListingOf(
    { path: 'C:\\Users', folders: [{ name: 'dev', repository: false }], truncated: false },
    {},
    'm',
  )
  assert.equal(drive.ok && drive.parent, 'C:\\')
  assert.equal(drive.ok && drive.entries[0]!.path, 'C:\\Users\\dev')
  assert.equal(folderListingOf(null, {}, 'mac-mini').ok, false)
})

test('a repository is picked from the list, or typed as a link and taken with Enter', () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('GitHub repository').click())
  expect(knowledge.loadRepositories).toHaveBeenCalled()
  const field = document.querySelector<HTMLInputElement>('input[aria-label="owner/name or a GitHub link"]')
  assert.ok(field)
  assert.equal(document.activeElement, field, 'the search takes focus as the page slides in')
  type(field, 'https://github.com/acme/notes.git')
  key('Enter')
  expect(knowledge.set).toHaveBeenCalledWith({ kind: 'repository', repository: 'acme/notes' })
})

test('the search narrows the repositories, and one is set by clicking it', () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('GitHub repository').click())
  type(document.querySelector<HTMLInputElement>('input[aria-label="owner/name or a GitHub link"]')!, 'hand')
  assert.deepEqual(
    rows()
      .filter((entry) => entry.dataset.knowledgeRepository)
      .map((entry) => entry.dataset.knowledgeRepository),
    ['acme/handbook'],
  )
  React.act(() => row('acme/handbook').click())
  expect(knowledge.set).toHaveBeenCalledWith({ kind: 'repository', repository: 'acme/handbook' })
})

test('an MCP server installed there is set by clicking it', () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('MCP server').click())
  React.act(() => row('docs-search').click())
  expect(knowledge.set).toHaveBeenCalledWith({ kind: 'mcp', serverId: 'docs-search' })
})

test('"Add an MCP server" is offered where the host gives a way to add one, and calls it', () => {
  // Every "Add a server" goes to one place, the Extensions page on its MCP
  // servers filter, which the host opens. A chat on another machine passes
  // none, so the row is not drawn there.
  const knowledge = model()
  const onAddServer = vi.fn()
  const host = render(<ComposerPlusMenu placement="top-start" knowledge={knowledge} onAddServer={onAddServer} />)
  React.act(() => host.querySelector<HTMLButtonElement>('[data-composer-options="true"]')!.click())
  React.act(() => row('Knowledge base').click())
  React.act(() => row('MCP server').click())
  React.act(() => row('Add an MCP server').click())
  expect(onAddServer).toHaveBeenCalledTimes(1)
})

test('with no way to add a server, the MCP page offers none', () => {
  openPlus(model())
  React.act(() => row('Knowledge base').click())
  React.act(() => row('MCP server').click())
  assert.ok(!rows().some((entry) => entry.textContent?.includes('Add an MCP server')))
})

test('"Don\'t use a knowledge base" removes it', () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row("Don't use a knowledge base").click())
  expect(knowledge.set).toHaveBeenCalledWith(null)
})

test('Escape goes back a page, then closes', () => {
  const knowledge = model()
  openPlus(knowledge)
  React.act(() => row('Knowledge base').click())
  React.act(() => row('Folder').click())
  key('Escape')
  assert.equal(activePage()?.getAttribute('aria-label'), 'Knowledge base')
  key('Escape')
  assert.equal(activePage()?.getAttribute('data-sliding-menu-page'), 'root')
  key('Escape')
  assert.equal(document.querySelector('[role="menu"][aria-label="Options"]'), null)
})

test('New chat’s chip shows only once one is set, and opens at the kinds with "Don\'t use a knowledge base"', () => {
  const unset = render(<KnowledgeBaseChip model={model({}, { ...STATE, knowledgeBase: null })} />)
  assert.equal(unset.querySelector('[data-knowledge-chip]'), null)
  const knowledge = model()
  const host = render(<KnowledgeBaseChip model={knowledge} />)
  const chip = host.querySelector<HTMLButtonElement>('[data-knowledge-chip="true"]')
  assert.ok(chip)
  // The glyph alone: where it is is its name, and shows on hover.
  assert.equal(chip.textContent, '')
  assert.equal(chip.getAttribute('aria-label'), 'Knowledge base: ~/notes/studio-knowledge')
  React.act(() => chip.click())
  assert.equal(activePage()?.getAttribute('data-sliding-menu-page'), 'root')
  assert.ok(row('Folder'))
  React.act(() => row("Don't use a knowledge base").click())
  expect(knowledge.set).toHaveBeenCalledWith(null)
})

test('a write answered after the menu moved to another machine is not shown there', async () => {
  let finish!: (value: unknown) => void
  studio.read.mockImplementation(async (target: { route: string }) => ({
    ok: true,
    value: { ...STATE, knowledgeBase: target.route === 'machine-b' ? null : STATE.knowledgeBase },
  }))
  studio.set.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  let seen: KnowledgeBaseModel | null = null
  function Probe({ route }: { route: string }) {
    seen = useKnowledgeBase({ target: { route, name: route }, folder: '/Users/dev/studio' }, { eager: true })
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  unmounts.push(() => {
    React.act(() => root.unmount())
    host.remove()
  })
  await React.act(async () => root.render(<Probe route="machine-a" />))
  let writing: Promise<unknown> | null = null
  await React.act(async () => {
    writing = seen!.set({ kind: 'mcp', serverId: 'docs-search' })
  })
  await React.act(async () => root.render(<Probe route="machine-b" />))
  await React.act(async () => {
    finish({
      ok: true,
      value: {
        projectRoot: '/Users/dev/studio',
        knowledgeBase: { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' },
      },
    })
    await writing
  })
  const loaded = seen!.loaded
  assert.ok(loaded.state === 'ready' && loaded.value.knowledgeBase === null, 'machine B shows its own, not A’s write')
})

test('the model asks the machine the chat runs on, about its folder, and keeps what was set', async () => {
  const server = { kind: 'mcp' as const, serverId: 'docs-search', name: 'docs-search' }
  // Read as unset first; read again after the write, as the machine then has it.
  studio.read
    .mockResolvedValueOnce({ ok: true, value: { ...STATE, knowledgeBase: null } })
    .mockResolvedValue({ ok: true, value: { ...STATE, knowledgeBase: server } })
  studio.set.mockResolvedValue({ ok: true, value: { projectRoot: '/Users/dev/studio', knowledgeBase: server } })
  let seen: KnowledgeBaseModel | null = null
  function Probe() {
    seen = useKnowledgeBase(
      { target: { route: 'tailnet:mac-mini', name: 'mac-mini' }, folder: '/Users/dev/studio' },
      { eager: true },
    )
    return null
  }
  await React.act(async () => {
    render(<Probe />)
  })
  expect(studio.read).toHaveBeenCalledWith({ route: 'tailnet:mac-mini', name: 'mac-mini' }, '/Users/dev/studio')
  assert.equal(seen!.loaded.state, 'ready')
  assert.equal(typeof seen!.chooseFolder, 'function', 'another machine’s folders are walked in a dialog')
  await React.act(async () => seen!.set({ kind: 'mcp', serverId: 'docs-search' }))
  expect(studio.set).toHaveBeenCalledWith({ route: 'tailnet:mac-mini', name: 'mac-mini' }, '/Users/dev/studio', {
    kind: 'mcp',
    serverId: 'docs-search',
  })
  const loaded = seen!.loaded
  assert.ok(loaded.state === 'ready' && loaded.value.knowledgeBase?.kind === 'mcp')
})

test('a knowledge base set through one reader is read again by the others of that machine, nested projects too', async () => {
  const folder = { kind: 'folder' as const, path: '/Users/dev/notes/other' }
  studio.read.mockResolvedValue({ ok: true, value: { ...STATE, knowledgeBase: null } })
  studio.set.mockResolvedValue({ ok: true, value: { projectRoot: '/Users/dev/studio', knowledgeBase: folder } })
  const seen: Record<string, KnowledgeBaseModel | null> = {}
  function Probe({ id, route, project, eager }: { id: string; route: string; project: string; eager: boolean }) {
    seen[id] = useKnowledgeBase({ target: { route, name: route }, folder: project }, { eager })
    return null
  }
  await React.act(async () => {
    render(
      <>
        <Probe id="setter" route="local" project="/Users/dev/studio" eager={false} />
        <Probe id="pill" route="local" project="/Users/dev/studio" eager />
        <Probe id="unread" route="local" project="/Users/dev/studio" eager={false} />
        <Probe id="nested" route="local" project="/Users/dev/studio/packages/app" eager />
        <Probe id="elsewhere" route="tailnet:mac-mini" project="/Users/dev/studio" eager />
      </>,
    )
  })
  // The pills' own reads and the other machine's: the setter and "unread" read nothing yet.
  expect(studio.read).toHaveBeenCalledTimes(3)
  studio.read.mockClear()
  studio.read.mockResolvedValue({ ok: true, value: { ...STATE, knowledgeBase: folder } })
  await React.act(async () => seen.setter!.set(folder))
  const asked = studio.read.mock.calls.map(([target]) => (target as { route: string }).route)
  // The setter reads again itself, once; the pill and the nested project, which
  // may take the outer one's, hear it; the other machine and the reader that
  // never read do not.
  assert.deepEqual(asked.sort(), ['local', 'local', 'local'])
  const pill = seen.pill!.loaded
  assert.ok(pill.state === 'ready' && pill.value.knowledgeBase?.kind === 'folder', 'the pill shows the new one')
  assert.equal(seen.unread!.loaded.state, 'idle')
})

test('an eager reader reads again as the window comes back to the front; a menu reader does not', async () => {
  studio.read.mockResolvedValue({ ok: true, value: STATE })
  let seen: KnowledgeBaseModel | null = null
  function Probe({ eager }: { eager: boolean }) {
    const model = useKnowledgeBase(
      { target: { route: 'local', name: 'local' }, folder: '/Users/dev/studio' },
      { eager },
    )
    if (eager) seen = model
    return null
  }
  await React.act(async () => {
    render(
      <>
        <Probe eager />
        <Probe eager={false} />
      </>,
    )
  })
  expect(studio.read).toHaveBeenCalledTimes(1)
  await React.act(async () => {
    window.dispatchEvent(new dom.window.Event('focus'))
  })
  expect(studio.read).toHaveBeenCalledTimes(2)
  assert.equal(seen!.lastShown, '~/notes/studio-knowledge')
  // A machine that does not answer then (offline), as the window comes back
  // or as the "+" menu opens, leaves the place it last named: the pill stays,
  // while the menu says why it cannot read.
  studio.read.mockResolvedValue({ ok: false, message: 'mac-mini is not connected.' })
  await React.act(async () => {
    window.dispatchEvent(new dom.window.Event('focus'))
  })
  await React.act(async () => seen!.load())
  expect(studio.read).toHaveBeenCalledTimes(4)
  assert.equal(seen!.loaded.state, 'refused')
  assert.equal(seen!.lastShown, '~/notes/studio-knowledge')
  // Removed there, it goes.
  studio.read.mockResolvedValue({ ok: true, value: { ...STATE, knowledgeBase: null } })
  await React.act(async () => seen!.load())
  assert.equal(seen!.lastShown, null)
})

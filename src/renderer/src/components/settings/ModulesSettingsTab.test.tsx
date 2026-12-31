// @vitest-environment jsdom
//
// Settings › Extensions, driven the way a person does: review and approve,
// the one switch, the glyphs and what they name, the details (what its
// extension.json declares), the restart line, the one list of what is
// installed and what the catalogues offer, the search and its filter, the
// folded built-ins, install from a folder, and uninstall through the Studio.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { CapabilityManifest, ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { copy } from '../../../../shared/copy'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useToastStore } from '../../store/toastStore'
import { ConfirmActionHost } from '../actions/confirmAction'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'
import { ModulesSettingsTab } from './ModulesSettingsTab'
import { COMING_SOON_IDS, MODULE_CATEGORY_GROUPS } from './ModuleControls'
import type { StudioModuleSummary } from '../../../../../packages/studio-protocol/src/public'
import { adoptExtensionsDouble } from '../../studio/extensions.double'
import { requestExtensionPage } from './extensionPageRequest'

// What the window's Studio is extended with: answered from this test's own stand-in for the window.
vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)

const window_ = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../studio/managedPolicy', async (original) => ({
  ...(await original<object>()),
  useManagedPolicy: () => window_.managed,
}))

const registry = {
  getWorkspaceTypeModule: () => null,
}

vi.mock('../../modules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../modules')>()),
  getRendererHost: () => registry,
  onThirdPartyRendererModulesLoaded: () => () => {},
  refreshThirdPartyRendererModules: async () => {},
}))

// Whether the window is a browser tab, read by the mocks below before the module body runs.
const tab = vi.hoisted(() => ({ browser: false }))

// What runs on the window's Studio is changed through it (`extension.approve`,
// `extension.uninstall`); this stands in for the window's connection.
vi.mock('../../studio/moduleLifecycle', () => {
  const lifecycle = () => ({
    setEnabled: async (id: string, enabled: boolean | null) => {
      enableCalls.push([id, enabled])
      return setEnabledAnswer
    },
    install: async (path: string) => {
      installCalls.push(path)
      return installAnswer
    },
    approve: async (id: string, fingerprint: string) => {
      approveCalls.push([id, fingerprint])
      return { ok: true }
    },
    installFrom: async (from: unknown) => {
      installFromCalls.push(from)
      return installFromAnswer
    },
    update: async (id: string, version?: string) => {
      updateCalls.push(version ? `${id}@${version}` : id)
      return { ok: false, message: 'not here' }
    },
    addCatalogue: async (url: string) => {
      addCatalogueCalls.push(url)
      return { ok: true, catalogue: { id: `git:${url}`, kind: 'added', name: 'Acme', url, entries: [] } }
    },
    removeCatalogue: async () => removeCatalogueAnswer,
    uninstall: async (id: string) => {
      uninstallCalls.push(id)
      installed = installed.filter((candidate) => candidate.manifest.id !== id)
      return { ok: true, removedModuleIds: [id] }
    },
  })
  // A browser tab: its Studio is another machine, so it has no folder lifecycle.
  return { windowModuleLifecycle: () => (tab.browser ? null : lifecycle()), windowCatalogueLifecycle: lifecycle }
})

// A browser tab has no window switches of its own Studio either.
vi.mock('../../studio/moduleSwitches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../studio/moduleSwitches')>()
  return {
    ...actual,
    windowModuleSwitches: (store: Parameters<typeof actual.windowModuleSwitches>[0]) =>
      tab.browser ? null : actual.windowModuleSwitches(store),
  }
})

// The catalogues the window's Studio reads: one community listing.
vi.mock('../../studio/extensionCatalogue', () => ({
  extensionCatalogueApi: {
    catalogues: async () => cataloguesServed,
    entry: async (catalogue: string, id: string) => {
      catalogueEntryCalls.push([catalogue, id])
      return {
        ok: true,
        entry: {
          ...NOTES_LISTING,
          catalogue,
          catalogueName: 'Community',
          source: { url: 'https://github.com/acme/notes.git', ref: 'main' },
          commit: 'a'.repeat(40),
          contentHash: 'b'.repeat(64),
          ownerId: 7,
          releases: [{ version: '1.0.0', minimumStudio: '0.13.0' }],
          alsoListedBy: [],
        },
      }
    },
    image: async () => null,
  },
}))

vi.mock('../../modules/extension-contributions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../modules/extension-contributions')>()),
  getExtensionContributionsState: (id: string) => (id === 'local.decision-log' ? { status: 'loaded' } : undefined),
}))

type Contributes = ThirdPartyModuleView['extension']['contributes']

function module(
  id: string,
  displayName: string,
  overrides: Partial<Omit<ThirdPartyModuleView, 'manifest' | 'launch' | 'extension'>> & {
    manifest?: Partial<CapabilityManifest>
    launch?: Partial<ThirdPartyModuleView['launch']>
    contributes?: Partial<Contributes>
  } = {},
): ThirdPartyModuleView {
  const { manifest, launch, contributes, ...rest } = overrides
  const [publisher, extensionId] = id.split('.') as [string, string]
  return {
    approval: { state: 'approved', fingerprint: 'sha256-ok' },
    signature: 'unsigned',
    mcpTools: [],
    extension: {
      manifestVersion: 1,
      id: extensionId,
      version: '1.0.0',
      engines: { studio: '>=0.13.0' },
      tier: 'worker',
      name: displayName,
      permissions: [...(manifest?.permissions ?? [])],
      main: 'dist/main.cjs',
      contributes: {
        commands: [],
        menus: [],
        topBarItems: [],
        panels: [],
        doors: [],
        settingsSections: [],
        mcpTools: [],
        hooks: [],
        events: [],
        syntaxes: [],
        themes: [],
        customEditors: [],
        keybindings: [],
        statusBarItems: [],
        settings: [],
        skills: [],
        mcpServers: [],
        speechProviders: [],
        ...contributes,
      },
    },
    ...rest,
    manifest: {
      id,
      displayName,
      version: '1.0.0',
      publisher,
      defaultEnabled: true,
      source: 'third-party',
      ...manifest,
    },
    launch: {
      status: 'runs_worker',
      hasMainEntry: true,
      expectedToLoad: true,
      mainLoaded: true,
      rendererEntry: { availability: 'available' },
      ...launch,
    },
  }
}

const INSIGHTS = module('acme.insights', 'Insights', {
  approval: { state: 'pending', fingerprint: 'sha256-insights' },
  launch: { status: 'awaiting_approval', mainLoaded: false },
  manifest: {
    summary: 'Usage and equivalent API cost across your chats, and prompt coaching every morning.',
    permissions: ['conversation:own', 'conversation:read', 'github:api', 'storage:own'],
  },
})
const SIGNED = module('acme.kanban', 'Task Board', {
  approval: { state: 'pending', fingerprint: 'sha256-kanban', growth: ['the "workspace:operate" permission'] },
  signature: 'signed',
  signer: 'f'.repeat(64),
  launch: { status: 'awaiting_approval', mainLoaded: false },
  manifest: { permissions: ['workspace:read', 'workspace:operate'] },
})
const DECISION_LOG = module('local.decision-log', 'Decision Log', {
  mcpTools: ['decisions_record', 'decisions_search'],
  manifest: { summary: 'Durable decisions.', permissions: ['tools:contribute', 'storage:own', 'conversation:read'] },
  contributes: {
    doors: [{ id: 'decisions', title: 'Decisions', icon: 'notes', entry: 'dist/decisions.js' }],
    commands: [
      { id: 'decisions.record', title: 'Record a decision' },
      { id: 'decisions.git', title: 'Open Git', action: 'panel.git.toggle' },
    ],
    mcpTools: [
      { name: 'decisions_record', description: 'Record one.', access: 'operate' },
      { name: 'decisions_search', description: 'Search them.', access: 'read' },
    ],
  },
})
const PR_RADAR = module('acme.pr-radar', 'PR Radar', {
  signature: 'signed',
  signer: 'e'.repeat(64),
  launch: { mainLoaded: false },
  manifest: { permissions: ['github:api'] },
})
const TAMPERED = module('acme.tampered', 'Tampered', {
  approval: { state: 'unavailable' },
  signature: 'invalid',
  launch: { status: 'blocked_invalid', mainLoaded: false },
})

const NOTES_LISTING = {
  id: 'acme.notes',
  name: 'Notes',
  publisher: 'acme',
  description: 'Take notes.',
  categories: ['productivity'],
  version: '1.0.0',
  installable: true,
  tier: 'declarative' as const,
  permissions: [],
  contributes: [{ kind: 'skills', name: 'notes' }],
  label: 'Community · acme',
}

let installed: ThirdPartyModuleView[] = []
let installAnswer:
  | { ok: true; moduleId: string; approval: { state: 'pending'; fingerprint: string }; strippedLinks: string[] }
  | { ok: false; message: string } = {
  ok: false,
  message: 'not here',
}
let openDirAnswer: string | null = null
const enableCalls: Array<[string, boolean | null]> = []
let setEnabledAnswer: { ok: true; module: null } | { ok: false; message: string } = { ok: true, module: null }
const approveCalls: Array<[string, string]> = []
const uninstallCalls: string[] = []
const installCalls: string[] = []
const installFromCalls: unknown[] = []
let installFromAnswer: { ok: false; message: string; folders?: string[] } = { ok: false, message: 'not here' }
const updateCalls: string[] = []
const addCatalogueCalls: string[] = []
let removeCatalogueAnswer: { ok: boolean; message?: string } = { ok: true }
const catalogueEntryCalls: Array<[string, string]> = []
const restartApp = vi.fn(async () => ({ restarting: false }))
let root: Root | null = null
let host: HTMLElement | null = null

const defaultCatalogues = (): unknown[] => [
  { id: 'official', kind: 'official', name: 'Official', entries: [] },
  { id: 'community', kind: 'community', name: 'Community', entries: [NOTES_LISTING] },
]
let cataloguesServed = defaultCatalogues()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  installed = [INSIGHTS, SIGNED, DECISION_LOG, PR_RADAR, TAMPERED]
  installAnswer = { ok: false, message: 'not here' }
  openDirAnswer = null
  tab.browser = false
  approveCalls.length = 0
  enableCalls.length = 0
  setEnabledAnswer = { ok: true, module: null }
  uninstallCalls.length = 0
  installCalls.length = 0
  installFromCalls.length = 0
  installFromAnswer = { ok: false, message: 'not here' }
  cataloguesServed = defaultCatalogues()
  updateCalls.length = 0
  addCatalogueCalls.length = 0
  removeCatalogueAnswer = { ok: true }
  catalogueEntryCalls.length = 0
  restartApp.mockClear()
  ;(window as unknown as { api: unknown }).api = {
    listThirdPartyModules: async () => ({ modules: installed, rejected: [] }),
    openDir: async () => openDirAnswer,
    restartApp,
    clipboardWriteText: async () => undefined,
  }
  useWorkspaceStore.setState((state) => ({
    appSettings: {
      ...state.appSettings,
      modules: { 'local.decision-log': true, 'acme.other-ext': false },
      moduleSettings: { 'module:local.decision-log': { theme: 'dark' } },
    },
  }))
  useToastStore.setState({ toasts: [] })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  document.body.innerHTML = ''
})

async function mount(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  const created = createRoot(host)
  root = created
  await act(async () =>
    created.render(
      <ConfirmDialogProvider>
        <ModulesSettingsTab />
        <ConfirmActionHost />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => {})
}

const panel = () => document.getElementById('settings-panel-modules')!
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll('button')] as HTMLButtonElement[]
const button = (name: string, scope: ParentNode = document) =>
  buttons(scope).find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
  )
const list = (label: string) => panel().querySelector(`ul[aria-label="${label}"]`)
const rowOf = (name: string) =>
  [...panel().querySelectorAll('li')].find((li) => li.querySelector('button')?.textContent?.trim() === name)!
const click = async (element: Element | undefined | null) => {
  expect(element).toBeTruthy()
  await act(async () => (element as HTMLElement).click())
  await act(async () => {})
}
const modal = () => document.querySelector('[role="dialog"][aria-modal="true"]')
/** What the toasts say, in one string. */
const toasted = () =>
  useToastStore
    .getState()
    .toasts.map((toast) => `${toast.title} ${toast.description ?? ''}`)
    .join('\n')
/** The names on the page, in order: what is installed, then what the catalogues offer. */
const rowNames = () =>
  ['Installed', 'Available']
    .flatMap((label) => [...(list(label)?.querySelectorAll(':scope > li') ?? [])])
    .map((li) => {
      const first = li.querySelector('button')
      const label = first?.getAttribute('aria-label') ?? ''
      if (label.startsWith('Show details for ')) return label.slice('Show details for '.length)
      return (first?.textContent ?? li.textContent ?? '').trim()
    })
const filterButton = () => panel().querySelector<HTMLButtonElement>('button[aria-label^="Filter extensions"]')
/** Ticks or unticks one box in the filter's menu, and closes the menu again. */
const toggleFilter = async (label: string) => {
  await click(filterButton())
  await click(
    [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((item) => item.textContent?.trim() === label),
  )
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
}
const typeInto = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('the page is Extensions: a search with its filter, Install and More, and nothing about itself', async () => {
  await mount()
  expect(panel().querySelector('h3')?.textContent).toBe('Extensions')
  // One list: no way to switch between browsing and what is installed.
  expect(button('Browse', panel())).toBeUndefined()
  expect(panel().querySelectorAll('[role="radio"]').length).toBe(0)
  // The filter's glyph sits inside the search field, at its end.
  const search = panel().querySelector<HTMLInputElement>('input[aria-label="Search extensions"]')!
  expect(search.parentElement?.contains(filterButton())).toBe(true)
  expect(filterButton()?.getAttribute('aria-label')).toBe('Filter extensions')
  await click(button('Install', panel()))
  const menu = document.querySelector('[role="menu"][aria-label="Install"]')!
  expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim())).toEqual([
    'From a folder',
    'As a development folder',
    'From a git URL',
  ])
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  await click(button('More', panel()))
  expect(
    [...document.querySelectorAll('[role="menu"][aria-label="More"] [role="menuitem"]')].map((item) =>
      item.textContent?.trim(),
    ),
  ).toEqual(['Refresh catalogues', 'Add catalogue', 'Remove the community catalogue'])
  // No trailing ellipsis on any label.
  expect(buttons().some((candidate) => (candidate.textContent?.trim() ?? '').endsWith('…'))).toBe(false)
})

test('what waits for approval first, with Review and no switch, then what is installed, then what the catalogues offer', async () => {
  await mount()
  expect(rowNames()).toEqual(['Insights', 'Task Board', 'Tampered', 'Decision Log', 'PR Radar', 'Notes'])
  const review = [...list('Installed')!.querySelectorAll(':scope > li')].slice(0, 3)
  expect(review.every((li) => li.querySelector('[role="switch"]') === null)).toBe(true)
  expect(button('Review Insights', review[0])).toBeTruthy()
  // An invalid signature can never be approved: words, and no Review.
  const tampered = rowOf('Tampered')
  expect(tampered.textContent).toContain('Can’t be approved')
  expect(button('Review Tampered', tampered)).toBeUndefined()
})

test('review says the code runs with full access, and approves the fingerprint it showed and turns on in one step', async () => {
  await mount()
  await click(button('Review Insights'))
  const dialog = modal()!
  expect(dialog.textContent).toContain('Approve Insights?')
  expect(dialog.textContent).toContain('on this computer with full access')
  expect(dialog.textContent).toContain(
    'with full access: your files, your programs, your network and your accounts. What you allow below limits only what it can do through BuildDog. It doesn’t limit what its own code does.',
  )
  expect(dialog.textContent).toContain('Needs care')
  expect(dialog.textContent).toContain('Runs chats with your agents')
  expect(dialog.textContent).toContain('Starts, messages and stops chats')
  expect(dialog.querySelector('ul[aria-label="Also"]')?.textContent).toContain('Saves its own data')
  // Approving loads it at once: nothing says it waits for a restart.
  expect(dialog.textContent).not.toContain('restart')
  // A signature is a badge, not a gate: no box to tick.
  expect(dialog.querySelector('input[type="checkbox"]')).toBeNull()
  const approve = button('Approve and turn on', dialog)!
  expect(approve.disabled).toBe(false)
  await click(approve)

  expect(approveCalls).toEqual([['acme.insights', 'sha256-insights']])
  expect(useWorkspaceStore.getState().appSettings.modules['acme.insights']).toBe(true)
  expect(modal()).toBeNull()
})

test('an update that asks for more says what is new before it is approved again', async () => {
  await mount()
  await click(button('Review Task Board'))
  const dialog = modal()!
  expect(dialog.textContent).toContain('Approve Task Board again?')
  expect(dialog.querySelector('section[aria-label="New in this version"]')?.textContent).toContain(
    'the "workspace:operate" permission',
  )
})

test('an installed extension has one switch, its state in words, and no approval switch', async () => {
  await mount()
  const row = rowOf('Decision Log')
  const switches = row.querySelectorAll('[role="switch"]')
  expect(switches.length).toBe(1)
  expect(switches[0]!.getAttribute('aria-label')).toBe('Enable Decision Log')
  expect(row.textContent).toContain('Running')
  expect(rowOf('PR Radar').textContent).toContain('Starts after restart')
  await click(switches[0])
  expect(useWorkspaceStore.getState().appSettings.modules['local.decision-log']).toBe(false)
})

test('sensitive access is one glyph per scope, named in full, listed on hover', async () => {
  await mount()
  const glyphs = rowOf('Insights').querySelector('[role="img"][aria-label^="Insights needs care"]') as HTMLElement
  expect(glyphs.getAttribute('aria-label')).toBe(
    'Insights needs care: Runs chats with your agents, Reads all your chats, Uses your GitHub sign-in',
  )
  expect(glyphs.querySelectorAll('svg').length).toBe(3)
  // The row never carries the consent sentences themselves.
  // Read from the copy, so a reworded sentence is still looked for.
  const consent = copy.modules.permissions.readEveryChatOnThis.replace(' (broad)', '')
  expect(rowOf('Insights').textContent).not.toContain(consent)
  await act(async () => {
    glyphs.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    await new Promise((resolve) => setTimeout(resolve, 260))
  })
  const tip = document.querySelector('[role="tooltip"]')
  expect(tip?.textContent).toContain('Reads all your chats')
  expect(tip?.querySelectorAll('li').length).toBe(3)
})

test('the full summary is on the row, never clipped to a line', async () => {
  await mount()
  const summary = [...rowOf('Insights').querySelectorAll('p')].find((p) => p.textContent?.startsWith('Usage'))!
  expect(summary.className).not.toMatch(/truncate|line-clamp/)
})

test('the name opens the details: what it adds, its access with ids, and the facts', async () => {
  await mount()
  await click(button('Decision Log'))
  const details = document.querySelector('[role="dialog"][aria-label="Decision Log details"]')!
  expect(details).toBeTruthy()
  const adds = details.querySelector('section[aria-label="Adds"]')!
  expect([...adds.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
    'Decisions view',
    '2 commands',
    '2 agent tools',
  ])
  expect(details.textContent).toContain('conversation:read')
  expect(details.textContent).toContain('Unsigned')
  expect(details.textContent).toContain('Local build')
  expect(details.textContent).toContain('By you')
  // Escape closes it and hands focus back to the name.
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.querySelector('[aria-label="Decision Log details"]')).toBeNull()
  expect(document.activeElement?.textContent).toBe('Decision Log')
})

test('an unapproved extension’s details offer Review and approve, and say what it declares before any code runs', async () => {
  installed = installed.map((candidate) =>
    candidate === INSIGHTS
      ? {
          ...INSIGHTS,
          extension: {
            ...INSIGHTS.extension,
            contributes: {
              ...INSIGHTS.extension.contributes,
              panels: [{ id: 'usage', title: 'Usage', entry: 'dist/usage.js' }],
            },
          },
        }
      : candidate,
  )
  await mount()
  await click(button('Insights'))
  const details = document.querySelector('[aria-label="Insights details"]')!
  expect([...details.querySelectorAll('section[aria-label="Adds"] li')].map((li) => li.textContent)).toEqual([
    'Usage panel',
  ])
  expect(details.textContent).toContain('Not approved')
  expect(button('Review and approve', details)).toBeTruthy()
})

test('a signed extension’s details name its key; a publisher’s own reads as its publisher', async () => {
  await mount()
  await click(button('PR Radar'))
  const details = document.querySelector('[aria-label="PR Radar details"]')!
  expect(details.textContent).toContain('Signed by acme')
  expect(details.textContent).not.toContain('Local build')
})

test('the restart line names what waits on the next launch and offers one primary action', async () => {
  await mount()
  const banner = panel().querySelector('[role="status"]')!
  expect(banner.textContent).toContain('Restart BuildDog to start PR Radar')
  await click(button('Restart now', banner))
  expect(restartApp).toHaveBeenCalledTimes(1)
  await click(button('Later', banner))
  expect(panel().textContent).not.toContain('Restart BuildDog to start')
})

test('the search narrows what is installed and what the catalogues offer alike', async () => {
  await mount()
  const input = panel().querySelector<HTMLInputElement>('input[aria-label="Search extensions"]')!
  await typeInto(input, 'radar')
  expect(rowNames()).toEqual(['PR Radar'])
  await typeInto(input, 'take notes')
  expect(rowNames()).toEqual(['Notes'])
  await typeInto(input, 'nowhere at all')
  expect(rowNames()).toEqual([])
  expect(panel().textContent).toContain('Nothing matches “nowhere at all”')
})

test('the Installed filter keeps to what is installed, and the glyph says that the list is filtered', async () => {
  await mount()
  expect(rowNames()).toContain('Notes')
  await toggleFilter('Installed')
  expect(rowNames()).toEqual(['Insights', 'Task Board', 'Tampered', 'Decision Log', 'PR Radar'])
  expect(filterButton()?.getAttribute('aria-label')).toBe('Filter extensions — filters active')
  await click(filterButton())
  expect(
    [...document.querySelectorAll('[role="menuitemcheckbox"]')].map((item) => [
      item.textContent?.trim(),
      item.getAttribute('aria-checked'),
    ]),
  ).toEqual([
    ['Installed', 'true'],
    ['Official', 'true'],
    ['Community', 'true'],
  ])
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  // Off again: the catalogue's row is back, and the glyph is plain.
  await toggleFilter('Installed')
  expect(rowNames()).toContain('Notes')
  expect(filterButton()?.getAttribute('aria-label')).toBe('Filter extensions')
})

test('a catalogue turned off hides what it offers and what was installed from it, and nothing else', async () => {
  installed = [
    { ...PR_RADAR, origin: { kind: 'community', label: 'Community · acme', catalogue: 'community' } },
    { ...DECISION_LOG, origin: { kind: 'official', label: 'Official', catalogue: 'official' } },
  ]
  await mount()
  expect(rowNames()).toEqual(['PR Radar', 'Decision Log', 'Notes'])
  await toggleFilter('Community')
  expect(rowNames()).toEqual(['Decision Log'])
  expect(filterButton()?.getAttribute('aria-label')).toBe('Filter extensions — filters active')
  await toggleFilter('Community')
  expect(rowNames()).toEqual(['PR Radar', 'Decision Log', 'Notes'])
})

test('under Installed, an extension from a git URL and a development folder stay whichever catalogues are off', async () => {
  const fromGit = module('acme.from-git', 'From Git', {
    origin: { kind: 'git', label: 'Unverified', source: { url: 'https://github.com/acme/from-git.git', ref: 'main' } },
  })
  const inDevelopment = module('local.in-development', 'In Development', {
    origin: { kind: 'development', label: 'Dev' },
    development: { folder: '/Users/dev/in-development', overrides: false },
  })
  installed = [fromGit, inDevelopment]
  await mount()
  await toggleFilter('Installed')
  expect(rowNames()).toEqual(['From Git', 'In Development'])
  await toggleFilter('Official')
  await toggleFilter('Community')
  expect(rowNames()).toEqual(['From Git', 'In Development'])
})

test('catalogues that could not be read are one notice, in plain words, with the way to ask again', async () => {
  const error = 'getaddrinfo ENOTFOUND github.com'
  cataloguesServed = [
    { id: 'official', kind: 'official', name: 'Official', error, entries: [] },
    { id: 'community', kind: 'community', name: 'Community', error, entries: [NOTES_LISTING] },
  ]
  await mount()
  expect(panel().textContent?.match(/Couldn’t load/g)).toHaveLength(1)
  expect(panel().textContent).toContain('This is the list from last time.')
  expect(rowNames()).toContain('Notes')
  // A catalogue that is turned off has nothing to say.
  await toggleFilter('Community')
  expect(panel().textContent).toContain('Couldn’t load the Official catalogue')
  cataloguesServed = [{ id: 'official', kind: 'official', name: 'Official', entries: [] }]
  await click(button('Try again', panel()))
  expect(panel().textContent).not.toContain('Couldn’t load')
})

test('the More menu removes the community catalogue after asking', async () => {
  await mount()
  await click(button('More', panel()))
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === 'Remove the community catalogue',
    ),
  )
  expect(modal()?.textContent).toContain('Remove the community catalogue?')
  expect(modal()?.textContent).toContain('Extensions you installed from it stay, but they won’t update anymore.')
  // Refused, the question stays and says why.
  removeCatalogueAnswer = { ok: false, message: 'An administrator chose the catalogues.' }
  await click(button('Remove', modal()!))
  expect(modal()?.textContent).toContain('An administrator chose the catalogues.')
})

test('built-in modules are open when the page has nothing else', async () => {
  installed = []
  cataloguesServed = []
  await mount()
  expect(button('Built in', panel())!.getAttribute('aria-expanded')).toBe('true')
})

test('built-in modules are folded away until asked for', async () => {
  await mount()
  const toggle = button('Built in', panel())!
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(list('Built in')).toBeFalsy()
  await click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(list('Built in')!.textContent).toContain('Always on')
})

test('a built-in row shows what the Studio runs, and a switch the Studio refused says so and changes nothing', async () => {
  const manifest = MODULE_CATEGORY_GROUPS.flatMap((group) => group.manifests).find(
    (candidate) => !candidate.core && !COMING_SOON_IDS.has(candidate.id),
  )!
  // The window's copy says off; the Studio holds it on, and it does not run there.
  useWorkspaceStore.getState().setModuleEnabled(manifest.id, false)
  const api = (window as unknown as { api: Record<string, unknown> }).api
  api.listStudioModules = async (): Promise<StudioModuleSummary[]> => [
    {
      id: manifest.id,
      name: manifest.displayName,
      version: manifest.version,
      source: 'bundled',
      enabled: true,
      running: false,
      blocked: 'It needs another extension that’s switched off.',
      methods: [],
    },
  ]
  await mount()
  await click(button('Built in', panel()))
  const row = [...list('Built in')!.querySelectorAll('li')].find((li) =>
    li.textContent?.includes(manifest.displayName),
  )!
  expect(row.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true')
  expect(row.querySelector('[data-testid="module-not-running"]')?.textContent).toBe(
    'It needs another extension that’s switched off.',
  )
  expect(useWorkspaceStore.getState().appSettings.modules?.[manifest.id]).toBe(true)

  setEnabledAnswer = { ok: false, message: 'Couldn’t save your choice.' }
  await click(row.querySelector('[role="switch"]'))
  expect(enableCalls).toContainEqual([manifest.id, false])
  expect(toasted()).toContain('Couldn’t save your choice.')
  expect(useWorkspaceStore.getState().appSettings.modules?.[manifest.id]).toBe(true)
})

test('the Scheduled agents switch is off and locked where the policy lets nothing run at a set time', async () => {
  window_.managed = {
    policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  try {
    await mount()
    await click(button('Built in', panel()))
    const row = [...list('Built in')!.querySelectorAll('li')].find((li) =>
      li.textContent?.includes('Scheduled agents'),
    )!
    const toggle = row.querySelector<HTMLButtonElement>('[role="switch"]')!
    expect([toggle.getAttribute('aria-checked'), toggle.disabled]).toEqual(['false', true])
    expect(row.textContent).toContain('Acme manages this setting.')
  } finally {
    window_.managed = null
  }
})

test('what the managed policy lets nobody install is not offered, and the page names the organisation', async () => {
  const under = async (extensions: object) => {
    window_.managed = {
      policy: { version: 1, organization: 'Acme', limits: { extensions } },
      organization: 'Acme',
      supportUrl: null,
    }
    await act(async () => root?.unmount())
    host?.remove()
    await mount()
  }
  const installMenu = () =>
    buttons(panel()).find((each) => each.textContent?.trim() === 'Install' && each.getAttribute('aria-haspopup'))
  const more = async () => {
    await click(button('More', panel()))
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim())
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    return items
  }
  try {
    await under({ enabled: false })
    expect(panel().textContent).toContain('Acme has switched extensions off on this machine.')
    expect(installMenu()).toBeUndefined()
    expect(button('Install Notes')).toBeUndefined()
    expect(await more()).not.toContain('Add catalogue')

    // The catalogue stays open to install from, and nowhere else does.
    await under({ catalogueOnly: true })
    expect(panel().textContent).toContain('Acme only allows extensions from the BuildDog catalogue on this machine.')
    expect(installMenu()).toBeUndefined()
    expect(button('Install Notes')).toBeTruthy()

    // An extension that is not on the list says so in its own row.
    await under({ allow: ['other/*'] })
    expect(installMenu()).toBeTruthy()
    expect(button('Install Notes')).toBeUndefined()
    expect(list('Available')?.textContent).toContain('Acme does not allow this extension on this machine.')
  } finally {
    window_.managed = null
  }
})

test('a module added from a folder is uninstalled by the Studio, and forgotten here', async () => {
  await mount()
  await click(button('More for Decision Log'))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Uninstall'))
  // The question stands alone: the row's details do not open over it.
  expect(document.querySelector('[data-details-root]')).toBeNull()
  const confirm = buttons(modal()!).find((candidate) => candidate.textContent?.trim() === 'Uninstall')
  expect(document.body.textContent).toContain('Anything it saved in your projects stays')
  await click(confirm)

  expect(uninstallCalls).toEqual(['local.decision-log'])
  const settings = useWorkspaceStore.getState().appSettings
  expect(settings.modules).toEqual({ 'acme.other-ext': false })
  expect(settings.moduleSettings?.['module:local.decision-log']).toBeUndefined()
  expect(rowOf('PR Radar')).toBeTruthy()
  expect(panel().textContent).not.toContain('Decision Log')
})

test('a browser tab installs, approves, switches and uninstalls on the Studio, and types a folder’s path', async () => {
  tab.browser = true
  await mount()
  await click(button('Install', panel()))
  expect(
    [...document.querySelectorAll('[role="menu"][aria-label="Install"] [role="menuitem"]')].map((item) =>
      item.textContent?.trim(),
    ),
  ).toEqual(['From a folder', 'As a development folder', 'From a git URL'])
  // A tab has no folder picker, so the folder on the Studio's machine is typed.
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'From a folder'),
  )
  const dialog = modal()!
  await typeInto(dialog.querySelector('input') as HTMLInputElement, '/home/dev/notes')
  await click(button('Install', dialog))
  expect(installCalls).toEqual(['/home/dev/notes'])

  // Approving turns it on on the Studio, not only in this tab's copy.
  await click(button('Review Insights'))
  await click(button('Approve and turn on', modal()!))
  expect(approveCalls).toEqual([['acme.insights', 'sha256-insights']])
  expect(enableCalls).toEqual([['acme.insights', true]])
  expect(useWorkspaceStore.getState().appSettings.modules['acme.insights']).toBe(true)

  // A row's switch reaches the Studio too; one it refused changes nothing here.
  setEnabledAnswer = { ok: false, message: 'Couldn’t save your choice.' }
  await click(rowOf('Decision Log').querySelector('[role="switch"]'))
  expect(enableCalls.at(-1)).toEqual(['local.decision-log', false])
  expect(toasted()).toContain('Couldn’t save your choice.')
  expect(useWorkspaceStore.getState().appSettings.modules['local.decision-log']).toBe(true)
  setEnabledAnswer = { ok: true, module: null }
  await click(rowOf('Decision Log').querySelector('[role="switch"]'))
  expect(useWorkspaceStore.getState().appSettings.modules['local.decision-log']).toBe(false)

  await click(button('More for Decision Log'))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Uninstall'))
  await click(buttons(modal()!).find((candidate) => candidate.textContent?.trim() === 'Uninstall'))
  expect(uninstallCalls).toEqual(['local.decision-log'])
  expect(panel().textContent).not.toContain('Decision Log')
})

test('a folder install that left symbolic links out says which', async () => {
  openDirAnswer = '/Users/dev/extensions/notes'
  installAnswer = {
    ok: true,
    moduleId: 'local.notes',
    approval: { state: 'pending', fingerprint: 'sha256-notes' },
    strippedLinks: ['dist/shared.js'],
  }
  await mount()
  await click(button('Install', panel()))
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'From a folder'),
  )
  expect(panel().textContent).toContain(
    'Some files were left out because they are only links to other files: dist/shared.js.',
  )
})

test('a folder install that waits for approval opens its review at once', async () => {
  openDirAnswer = '/Users/dev/extensions/insights'
  installAnswer = {
    ok: true,
    moduleId: 'acme.insights',
    approval: { state: 'pending', fingerprint: 'sha256-insights' },
    strippedLinks: [],
  }
  await mount()
  await click(button('Install', panel()))
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'From a folder'),
  )
  expect(modal()?.textContent).toContain('Approve Insights?')
})

test('a folder the Studio refuses says why', async () => {
  openDirAnswer = '/Users/dev/extensions/notes'
  installAnswer = { ok: false, message: 'It needs BuildDog 9.0.0 or newer.' }
  await mount()
  await click(button('Install', panel()))
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'From a folder'),
  )
  expect(toasted()).toContain('It needs BuildDog 9.0.0 or newer.')
})

test('an install link opens the extension’s page and installs nothing until Install is pressed', async () => {
  requestExtensionPage({ catalogue: 'community', id: 'acme.notes' })
  await mount()
  await act(async () => {})
  const page = panel().querySelector('article[aria-label="Notes"]')
  expect(page).toBeTruthy()
  expect(page?.textContent).toContain('Community · acme')
  expect(catalogueEntryCalls).toEqual([['community', 'acme.notes']])
  expect(installFromCalls).toEqual([])
  await click(button('Install', page!))
  // The whole release the page showed: a catalogue that lists anything else now is refused.
  expect(installFromCalls).toEqual([
    {
      catalogue: 'community',
      id: 'acme.notes',
      version: NOTES_LISTING.version,
      commit: 'a'.repeat(40),
      contentHash: 'b'.repeat(64),
      source: { url: 'https://github.com/acme/notes.git', ref: 'main' },
      ownerId: 7,
    },
  ])
})

test('a catalogue row installs from the list, pinned to the release that it lists, and the rest of the row opens its page', async () => {
  await mount()
  const rows = list('Available')
  expect(rows).toBeTruthy()
  // The row that the Extensions page draws: the name opens the page, and Install sits beside it.
  expect(rows?.textContent).toContain('Notes')
  expect(rows?.textContent).toContain('Take notes.')
  await click(button('Install Notes', rows!))
  expect(catalogueEntryCalls).toEqual([['community', 'acme.notes']])
  expect(installFromCalls).toEqual([
    {
      catalogue: 'community',
      id: 'acme.notes',
      version: NOTES_LISTING.version,
      commit: 'a'.repeat(40),
      contentHash: 'b'.repeat(64),
      source: { url: 'https://github.com/acme/notes.git', ref: 'main' },
      ownerId: 7,
    },
  ])
  expect(panel().querySelector('article[aria-label="Notes"]')).toBeNull()
  await click(button('Show details for Notes', list('Available')!))
  expect(panel().querySelector('article[aria-label="Notes"]')).toBeTruthy()
})

test('an install link naming a catalogue not added asks before adding it, and adds nothing when declined', async () => {
  requestExtensionPage({ catalogue: 'git:https://github.com/acme/catalogue.git', id: 'acme.notes' })
  await mount()
  await act(async () => {})
  expect(modal()?.textContent).toContain('Add catalogue https://github.com/acme/catalogue.git?')
  await click(button('Cancel', modal()!))
  expect(addCatalogueCalls).toEqual([])
  expect(catalogueEntryCalls).toEqual([])
  expect(installFromCalls).toEqual([])
})

test('a git URL install names its folder, and a marketplace’s plugin folders are offered to pick from', async () => {
  await mount()
  await click(button('Install', panel()))
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'From a git URL'),
  )
  const dialog = modal()!
  expect(dialog.textContent).toContain('Install from a git URL')
  const [url] = [...dialog.querySelectorAll('input')] as HTMLInputElement[]
  await typeInto(url!, 'https://github.com/acme/plugins.git#v2')
  installFromAnswer = {
    ok: false,
    message:
      'That repository is a Claude Code plugin marketplace. Name the folder of the plugin to install: plugins/review-kit.',
    folders: ['plugins/review-kit'],
  }
  await click(button('Install', dialog))
  expect(installFromCalls).toEqual([{ git: 'https://github.com/acme/plugins.git', ref: 'v2' }])

  // The dialog comes back with the answer, the URL kept, and the folders to pick from.
  const again = modal()!
  expect(again.textContent).toContain('plugin marketplace')
  expect(([...again.querySelectorAll('input')][0] as HTMLInputElement).value).toBe(
    'https://github.com/acme/plugins.git#v2',
  )
  await click(button('plugins/review-kit', again))
  await click(button('Install', again))
  expect(installFromCalls.at(-1)).toEqual({
    git: 'https://github.com/acme/plugins.git',
    ref: 'v2',
    path: 'plugins/review-kit',
  })
})

test('an install link naming the community catalogue, removed here, asks before adding it back', async () => {
  cataloguesServed = [{ id: 'official', kind: 'official', name: 'Official', entries: [] }]
  requestExtensionPage({ catalogue: 'community', id: 'acme.notes' })
  await mount()
  await act(async () => {})
  expect(modal()?.textContent).toContain('Add the community catalogue?')
  await click(button('Add catalogue', modal()!))
  expect(addCatalogueCalls).toEqual(['community'])
})

test('an update held for review says why, and reviewing it closes the details for the approval to show', async () => {
  installed = [{ ...DECISION_LOG, update: { version: '1.1.0', held: 'access', growth: ['the "network" permission'] } }]
  await mount()
  expect(rowOf('Decision Log').textContent).toContain(
    'Version 1.1.0 needs your review. It asks for the "network" permission.',
  )
  await click(button('Decision Log'))
  const details = document.querySelector('[role="dialog"][aria-label="Decision Log details"]')!
  // A press, as a pointer makes it: down, then the click.
  const review = button('Review version 1.1.0', details)!
  await act(async () => {
    review.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  await click(review)
  // The version the row showed, so a catalogue that lists another now is refused.
  expect(updateCalls).toEqual(['local.decision-log@1.1.0'])
  expect(document.querySelector('[aria-label="Decision Log details"]')).toBeNull()
})

test('a version Studio’s kill list removed says so, with why, and has no switch', async () => {
  installed = [
    {
      ...DECISION_LOG,
      killed: { reason: 'It sends your files away.', advisoryUrl: 'https://example.com/advisory' },
      launch: { ...DECISION_LOG.launch, status: 'killed' },
    },
  ]
  await mount()
  const row = rowOf('Decision Log')
  expect(row.textContent).toContain('Switched off by BuildDog')
  expect(row.textContent).toContain(
    'BuildDog turned this off because it blocked this version. It sends your files away.',
  )
  expect(row.querySelector('[role="switch"]')).toBeNull()
})

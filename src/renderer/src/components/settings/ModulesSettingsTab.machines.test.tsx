// @vitest-environment jsdom
//
// Settings ▸ Extensions on another machine that the window reaches: the
// machine chip picks it, the page lists that machine's extensions, and
// approving, switching, removing and installing from a typed folder happen
// there, over the window's connection to it. The review names the machine.
// A connection whose grant is not the owner's reads and changes nothing.
// And an extension that an agent installed there asks the person here.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import type { EnvironmentEntry } from '../../../../shared/environments'
import { STUDIO_EXTENSION_HOST_CAPABILITY } from '../../../../../packages/studio-protocol/src/public'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useToastStore } from '../../store/toastStore'
import { ConfirmActionHost } from '../actions/confirmAction'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'
import { ModulesSettingsTab } from './ModulesSettingsTab'
import { DevFolderApprovalHost } from './DevFolderApprovalHost'
import { adoptExtensionsDouble } from '../../studio/extensions.double'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'

vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)

vi.mock('../../modules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../modules')>()),
  getRendererHost: () => ({ getWorkspaceTypeModule: () => null }),
  onThirdPartyRendererModulesLoaded: () => () => {},
  refreshThirdPartyRendererModules: async () => {
    ownWindowRefreshes += 1
  },
}))

// This computer's own Studio: a lifecycle that records, so a change meant for another machine is seen not to land here.
const ownCalls: string[] = []
vi.mock('../../studio/moduleLifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../studio/moduleLifecycle')>()
  const lifecycle = () => ({
    setEnabled: async (id: string) => {
      ownCalls.push(`setEnabled ${id}`)
      return { ok: true, module: null }
    },
    install: async (path: string) => {
      ownCalls.push(`install ${path}`)
      return { ok: false, message: 'not here' }
    },
    approve: async (id: string) => {
      ownCalls.push(`approve ${id}`)
      return { ok: true }
    },
    uninstall: async (id: string) => {
      ownCalls.push(`uninstall ${id}`)
      return { ok: true, removedModuleIds: [id] }
    },
    devLoad: async () => ({ ok: false, message: 'not here' }),
    devUnload: async () => ({ ok: true }),
    installFrom: async () => ({ ok: false, message: 'not here' }),
    update: async () => ({ ok: false, message: 'not here' }),
    addCatalogue: async () => ({ ok: false, message: 'not here' }),
    removeCatalogue: async () => ({ ok: true }),
  })
  return { ...actual, windowModuleLifecycle: lifecycle, windowCatalogueLifecycle: lifecycle }
})

let ownWindowRefreshes = 0

function extension(id: string, name: string, overrides: Partial<ThirdPartyModuleView> = {}): ThirdPartyModuleView {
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
      name,
      permissions: ['storage:own'],
      main: 'src/main.ts',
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
        customEditors: [],
        keybindings: [],
        statusBarItems: [],
        settings: [],
        skills: [],
        mcpServers: [],
        providers: [],
      },
    },
    manifest: {
      id,
      displayName: name,
      version: '1.0.0',
      publisher,
      defaultEnabled: false,
      source: 'third-party',
      permissions: ['storage:own'],
    },
    launch: { status: 'runs_worker', hasMainEntry: true, expectedToLoad: true, mainLoaded: true },
    ...overrides,
  } as ThirdPartyModuleView
}

const TASKS = extension('local.tasks', 'Tasks', {
  approval: { state: 'pending', fingerprint: 'sha256-tasks' },
  launch: { status: 'awaiting_approval', hasMainEntry: true, expectedToLoad: false, mainLoaded: false },
})
const NOTES = extension('local.notes', 'Notes')

const up = { state: 'up' as const, detail: null, lastReachedAt: null }
const ENVIRONMENTS: EnvironmentEntry[] = [
  {
    environmentId: 'env-local',
    displayName: 'This Mac',
    routes: [{ kind: 'local' }],
    machine: { kind: 'local' },
    descriptor: null,
    connection: up,
    compatibility: 'compatible',
  },
  {
    environmentId: 'env-build-box',
    displayName: 'build-box',
    routes: [{ kind: 'ssh', machine: 'build-box' }],
    machine: { kind: 'ssh', host: 'build-box' },
    descriptor: null,
    connection: up,
    compatibility: 'compatible',
  },
] as EnvironmentEntry[]

let farInstalled: ThirdPartyModuleView[] = []
let farSwitches: Record<string, boolean> = {}
let studio: PairedStudiosDouble
let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ownCalls.length = 0
  ownWindowRefreshes = 0
  farInstalled = [TASKS, NOTES]
  farSwitches = { 'local.notes': true }
  ;(window as unknown as { api: unknown }).api = {
    listThirdPartyModules: async () => ({ machine: 'mac-mini', modules: [], rejected: [] }),
    environmentsList: async () => ENVIRONMENTS,
    onEnvironmentsChanged: () => () => {},
    openDir: async () => null,
    clipboardWriteText: async () => undefined,
  }
  studio = fakePairedStudios(
    (window as unknown as { api: object }).api,
    {
      'extension.installed': () => ({ machine: 'build-box', modules: farInstalled, rejected: [] }),
      'extension.list': () => ({
        modules: farInstalled.map((module) => ({ id: module.manifest.id, enabled: farSwitches[module.manifest.id] })),
      }),
      'extension.approve': (params) => {
        farInstalled = farInstalled.map((module) =>
          module.manifest.id === params.moduleId
            ? { ...module, approval: { state: 'approved', fingerprint: String(params.fingerprint) } }
            : module,
        )
        return { ok: true }
      },
      'extension.setEnabled': (params) => {
        farSwitches = { ...farSwitches, [String(params.moduleId)]: params.enabled === true }
        return { ok: true, module: null }
      },
      'extension.uninstall': (params) => {
        farInstalled = farInstalled.filter((module) => module.manifest.id !== params.moduleId)
        return { ok: true, removedModuleIds: [params.moduleId] }
      },
      'extension.install': () => ({
        ok: true,
        moduleId: 'local.board',
        approval: { state: 'pending', fingerprint: 'sha256-board' },
        strippedLinks: [],
      }),
    },
    { capabilities: [STUDIO_EXTENSION_HOST_CAPABILITY], owner: true },
  )
  useWorkspaceStore.setState((state) => ({ appSettings: { ...state.appSettings, modules: {} } }))
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  document.body.innerHTML = ''
})

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => {})
}

async function mount(element: React.ReactElement): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  const created = createRoot(host)
  root = created
  await act(async () =>
    created.render(
      <ConfirmDialogProvider>
        {element}
        <ConfirmActionHost />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
}

const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll('button')] as HTMLButtonElement[]
const button = (name: string, scope: ParentNode = document) =>
  buttons(scope).find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
  )
const click = async (element: Element | undefined | null) => {
  expect(element).toBeTruthy()
  await act(async () => (element as HTMLElement).click())
  await settle()
}
const modal = () => document.querySelector('[role="dialog"][aria-modal="true"]')
const writes = (method: string) =>
  studio.writes().filter((call) => call.method === method && call.connectionId === 'ssh:build-box')

async function pickBuildBox(): Promise<void> {
  await click(document.querySelector('[data-machine-trigger="true"]'))
  await click(document.querySelector('[data-machine-route="ssh:build-box"]'))
}

test('the machine chip picks build-box, whose extensions the page lists, and its review names build-box', async () => {
  await mount(<ModulesSettingsTab />)
  // This computer is the plain "This device" while nothing else runs on it.
  expect(document.querySelector('[data-machine-trigger="true"]')?.textContent).toContain('This device')
  await pickBuildBox()
  expect(document.querySelector('[data-machine-trigger="true"]')?.textContent).toContain('build-box')
  expect(button('Review Tasks')).toBeTruthy()
  // Built-in modules are this app's own, so they are listed for this computer only.
  expect(document.body.textContent).not.toContain('Built-in')

  await click(button('Review Tasks'))
  expect(modal()?.textContent).toContain('build-box')
  await click(button('Approve and turn on', modal()!))
  expect(writes('extension.approve').map((call) => call.params)).toEqual([
    { moduleId: 'local.tasks', fingerprint: 'sha256-tasks' },
  ])
  expect(writes('extension.setEnabled').map((call) => call.params)).toEqual([
    { moduleId: 'local.tasks', enabled: true },
  ])
  // Nothing of it reached this computer's Studio, nor the switches or halves of this window.
  expect(ownCalls).toEqual([])
  expect(ownWindowRefreshes).toBe(0)
  expect(useWorkspaceStore.getState().appSettings.modules['local.tasks']).toBeUndefined()
})

test('on build-box, a switch and a removal happen there', async () => {
  await mount(<ModulesSettingsTab />)
  await pickBuildBox()
  const notes = document.querySelector('[role="switch"][aria-label*="Notes"]') as HTMLElement
  expect(notes.getAttribute('aria-checked')).toBe('true')
  await click(notes)
  expect(writes('extension.setEnabled').map((call) => call.params)).toEqual([
    { moduleId: 'local.notes', enabled: false },
  ])
  await click(button('More for Notes'))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Uninstall'))
  await click(button('Uninstall', modal()!))
  expect(writes('extension.uninstall').map((call) => call.params)).toEqual([{ moduleId: 'local.notes' }])
  expect(ownCalls).toEqual([])
})

test('a folder on build-box is typed, and installed there', async () => {
  await mount(<ModulesSettingsTab />)
  await pickBuildBox()
  await click(button('Install'))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'From a folder'))
  const dialog = modal()!
  expect(dialog.textContent).toContain('build-box')
  const input = dialog.querySelector('input') as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '/home/dev/tasks')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(button('Install', dialog))
  expect(writes('extension.install').map((call) => call.params)).toEqual([{ path: '/home/dev/tasks' }])
  expect(ownCalls).toEqual([])
})

test('a connection to build-box that is not its owner’s lists its extensions and offers no change', async () => {
  studio.owner = false
  await mount(<ModulesSettingsTab />)
  await pickBuildBox()
  expect(document.body.textContent).toContain('Tasks')
  expect(button('Review Tasks')).toBeUndefined()
  // Its switch is shut, and pressing it changes nothing there or on this computer.
  const notes = document.querySelector('[role="switch"][aria-label*="Notes"]') as HTMLButtonElement
  expect(notes.disabled).toBe(true)
  await click(notes)
  expect(writes('extension.setEnabled')).toEqual([])
  expect(ownCalls).toEqual([])
  expect(useWorkspaceStore.getState().appSettings.modules['local.notes']).toBeUndefined()
  // Nothing to install with there, so no Install menu at all.
  expect(button('Install')).toBeUndefined()
})

test('moving from build-box to another machine never lists this computer’s extensions under it', async () => {
  const api = (window as unknown as { api: Record<string, unknown> }).api
  api.environmentsList = async () => [
    ...ENVIRONMENTS,
    {
      ...ENVIRONMENTS[1],
      environmentId: 'env-gpu-box',
      displayName: 'gpu-box',
      routes: [{ kind: 'ssh', machine: 'gpu-box' }],
      machine: { kind: 'ssh', host: 'gpu-box' },
    },
  ]
  let answerOwn: (() => void) | null = null
  const MINE = extension('local.mine', 'Mine')
  await mount(<ModulesSettingsTab />)
  await pickBuildBox()
  // This computer's list is slow from now on, so that it answers after gpu-box's.
  api.listThirdPartyModules = () =>
    new Promise((resolve) => {
      answerOwn = () => resolve({ machine: 'mac-mini', modules: [MINE], rejected: [] })
    })
  await click(document.querySelector('[data-machine-trigger="true"]'))
  await click(document.querySelector('[data-machine-route="ssh:gpu-box"]'))
  expect(document.querySelector('[data-machine-trigger="true"]')?.textContent).toContain('gpu-box')
  await act(async () => answerOwn?.())
  await settle()
  expect(document.body.textContent).toContain('Notes')
  expect(document.body.textContent).not.toContain('Mine')
})

test('an extension that an agent installed on build-box asks the person here, naming build-box', async () => {
  farInstalled = [{ ...TASKS, reviewAsked: true }]
  await mount(<DevFolderApprovalHost />)
  expect(modal()?.textContent).toContain('Approve Tasks?')
  expect(modal()?.textContent).toContain('build-box')
  await click(button('Approve and turn on', modal()!))
  expect(writes('extension.approve').map((call) => call.params)).toEqual([
    { moduleId: 'local.tasks', fingerprint: 'sha256-tasks' },
  ])
  expect(ownCalls).toEqual([])
})

test('a development folder that waits, as an older server may answer, is never asked about', async () => {
  farInstalled = [{ ...TASKS, development: { folder: '/Users/dev/tasks', overrides: false } }]
  await mount(<DevFolderApprovalHost />)
  expect(modal()).toBeNull()
})

test('a machine whose connection is not the owner’s is never asked about', async () => {
  studio.owner = false
  farInstalled = [{ ...TASKS, reviewAsked: true }]
  await mount(<DevFolderApprovalHost />)
  expect(modal()).toBeNull()
})

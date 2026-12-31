// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { sshConnection, wslConnectionReport } from '../../../../shared/environment-connections'
import type { EnvironmentEntry } from '../../../../shared/environments'
import {
  executionHostStateWords,
  type ExecutionHostSettings,
  type HostsListResult,
} from '../../../../shared/execution-host'
import { DEFAULT_SSH_ENVIRONMENT_SETTINGS } from '../../../../shared/ssh-environments'

const fixtures = vi.hoisted(() => ({
  state: {
    appSettings: { hosts: {} as Record<string, unknown>, machineMarks: {} as Record<string, unknown> },
    pluginCatalogEntries: [] as unknown[],
    setHostSettings: (() => {}) as (id: string, settings: unknown) => void,
    setMachineMark: (() => {}) as (id: string, mark: unknown) => void,
  },
  // The shared list of places on the window's server, as `useSharedPlaces` reads it.
  shared: null as unknown,
}))
vi.mock('../../hooks/useSharedPlaces', () => ({ useSharedPlaces: () => fixtures.shared }))
const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))
vi.mock('../../store/workspaceStore', () => ({
  useWorkspaceStore: (select: (state: typeof fixtures.state) => unknown) => select(fixtures.state),
}))

const { ConfirmDialogProvider } = await import('../ui')
const { MachinesSettingsTab, WslServerConnectionRows, serverWords, formatEnvLines, parseEnvLines, unreadableEnvLines } =
  await import('./MachinesSettingsTab')
const { resetEnvironmentsForTests } = await import('../../hooks/useEnvironments')

let root: Root
let host: HTMLDivElement
const writes: Array<[string, ExecutionHostSettings | null]> = []
const listCalls: unknown[] = []
let listing: HostsListResult = { hosts: [], wsl: null }
// Machines beyond this computer's, as main's list would hold them.
let others: EnvironmentEntry[] = []
const retries: string[] = []

/** The list main builds: this PC, the distributions turned on, then everything else. */
function environmentsNow(): EnvironmentEntry[] {
  const local: EnvironmentEntry = {
    environmentId: 'env-local',
    displayName: 'This PC (Windows)',
    routes: [{ kind: 'local' }],
    machine: { kind: 'local' },
    descriptor: null,
    connection: { state: 'up', detail: 'Always available', lastReachedAt: null },
    compatibility: 'unknown',
  }
  const hosts = fixtures.state.appSettings.hosts as Record<string, { enabled?: boolean } | undefined>
  const wsl = listing.hosts
    .filter((entry) => entry.kind === 'wsl' && hosts[entry.id]?.enabled === true)
    .flatMap((entry) =>
      wslConnectionReport(entry).map(({ route, connection }): EnvironmentEntry => ({
        environmentId: null,
        displayName: entry.label,
        routes: [route],
        machine: { kind: 'wsl', hostId: entry.id },
        descriptor: null,
        connection,
        compatibility: 'unknown',
      })),
    )
  return [local, ...wsl, ...others]
}

beforeEach(() => {
  writes.length = 0
  listCalls.length = 0
  retries.length = 0
  others = []
  fixtures.shared = null
  resetEnvironmentsForTests()
  fixtures.state.appSettings.hosts = {}
  fixtures.state.setHostSettings = (id, settings) => {
    writes.push([id, settings as ExecutionHostSettings | null])
  }
  listing = {
    hosts: [
      { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
      {
        id: 'wsl:Ubuntu',
        kind: 'wsl',
        label: 'WSL: Ubuntu',
        pathStyle: 'wsl',
        state: 'ready',
        isDefaultDistro: true,
        enabled: false,
        wslVersion: 2,
      },
    ],
    wsl: { available: true },
  }
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    platform: 'win32',
    hostsList: async (options: unknown) => {
      listCalls.push(options)
      return listing
    },
    onHostsChanged: () => () => {},
    environmentsList: async () => environmentsNow(),
    onEnvironmentsChanged: () => () => {},
    environmentsRetry: async (route: string) => void retries.push(route),
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(onShowAgentClis?: (id: string) => void, onOpenRemoteSettings?: () => void): Promise<void> {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <MachinesSettingsTab onShowAgentClis={onShowAgentClis} onOpenRemoteSettings={onOpenRemoteSettings} />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

const UBUNTU_ON = { 'wsl:Ubuntu': { enabled: true, cliCommands: {}, env: {} } }

test('every distribution is listed with its state, and Settings asks WSL afresh on open', async () => {
  await render()
  expect(listCalls).toEqual([{ all: true, refresh: true }])
  expect(host.textContent).toContain('This PC (Windows)')
  expect(host.textContent).toContain('WSL: Ubuntu')
  expect(host.textContent).toContain('Running · WSL 2')
})

test('turning a distribution on writes its settings whole', async () => {
  await render()
  const toggle = host.querySelector<HTMLElement>('[role="switch"]')
  expect(toggle).toBeTruthy()
  await act(async () => toggle!.click())
  expect(writes).toEqual([['wsl:Ubuntu', { enabled: true, cliCommands: {}, env: {} }]])
})

test("turning a distribution off and on again keeps its chats' views, as an unreachable machine's wait", async () => {
  fixtures.state.appSettings.hosts = { ...UBUNTU_ON }
  await render()
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click())
  expect(writes.at(-1)).toEqual(['wsl:Ubuntu', { enabled: false, cliCommands: {}, env: {} }])

  fixtures.state.appSettings.hosts = { 'wsl:Ubuntu': { enabled: false, cliCommands: {}, env: {} } }
  await render()
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click())
  expect(writes.at(-1)).toEqual(['wsl:Ubuntu', { enabled: true, cliCommands: {}, env: {} }])
})

/** Opens a machine's More menu and returns the names of its items. */
async function openMore(name: string): Promise<HTMLButtonElement[]> {
  const trigger = host.querySelector<HTMLButtonElement>(`[aria-label="More for ${name}"]`)
  expect(trigger).toBeTruthy()
  await act(async () => trigger!.click())
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
}

test("each machine that is on opens its agent CLIs on the Agents tab, from the row's More menu", async () => {
  const shown: string[] = []
  fixtures.state.appSettings.hosts = { 'wsl:Ubuntu': { enabled: true, cliCommands: {}, env: {} } }
  await render((id) => shown.push(id))
  // The row keeps no button for it in view: in a narrow window it took the name's width.
  expect(
    [...host.querySelectorAll('button')].some((button) => button.textContent === 'Agent CLIs on this machine'),
  ).toBe(false)
  const ubuntu = await openMore('WSL: Ubuntu')
  expect(ubuntu.map((item) => item.textContent)).toEqual(['Agent CLIs on this machine'])
  await act(async () => ubuntu[0]!.click())
  const thisPc = await openMore('This PC (Windows)')
  await act(async () => thisPc[0]!.click())
  expect(shown).toEqual(['wsl:Ubuntu', 'local'])
})

test('a distribution that is off offers no link: the Agents tab does not list it', async () => {
  await render(() => {})
  expect(host.querySelector('[aria-label="More for This PC (Windows)"]')).toBeTruthy()
  // Its only other action would have been that link, so it has no More menu at all.
  expect(host.querySelector('[aria-label="More for WSL: Ubuntu"]')).toBeNull()
})

test('the machine detail holds the machine, and no list of CLIs', async () => {
  fixtures.state.appSettings.hosts = UBUNTU_ON
  fixtures.state.pluginCatalogEntries = [{ id: 'codex', displayName: 'Codex', binary: 'codex', source: 'bundled' }]
  await render()
  const disclosure = host.querySelector<HTMLElement>('[aria-label="WSL: Ubuntu details"]')
  await act(async () => disclosure!.click())
  expect(host.querySelector('textarea[aria-label="WSL: Ubuntu environment"]')).toBeTruthy()
  expect(host.querySelector('input[aria-label="WSL: Ubuntu shell"]')).toBeTruthy()
  expect(host.textContent).not.toContain('Codex')
  expect(host.textContent).not.toContain('Command override')
})

test('WSL that did not answer says so', async () => {
  listing = { hosts: [listing.hosts[0]], wsl: { available: false, reason: 'WSL is not installed on this PC.' } }
  await render()
  expect(host.textContent).toContain("WSL didn't respond.")
})

async function openUbuntuEnvironment(): Promise<HTMLTextAreaElement> {
  fixtures.state.appSettings.hosts = UBUNTU_ON
  await render()
  const disclosure = host.querySelector<HTMLElement>('[aria-label="WSL: Ubuntu details"]')
  expect(disclosure).toBeTruthy()
  await act(async () => disclosure!.click())
  const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="WSL: Ubuntu environment"]')
  expect(field).toBeTruthy()
  return field!
}

async function type(field: HTMLTextAreaElement, text: string): Promise<void> {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('an environment edit is written when the panel goes away without a blur', async () => {
  const field = await openUbuntuEnvironment()
  await type(field, 'API_URL=http://localhost:3000')
  expect(writes).toEqual([])
  // Escape closes Settings by unmounting it; the field never blurs.
  await act(async () => root.unmount())
  expect(writes).toEqual([
    ['wsl:Ubuntu', { enabled: true, cliCommands: {}, env: { API_URL: 'http://localhost:3000' } }],
  ])
  root = createRoot(host)
})

test('an environment edit is written a moment after typing stops', async () => {
  const field = await openUbuntuEnvironment()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await type(field, 'A=1')
    await type(field, 'A=12')
    expect(writes).toEqual([])
    await act(async () => vi.advanceTimersByTime(1_000))
    expect(writes).toEqual([['wsl:Ubuntu', { enabled: true, cliCommands: {}, env: { A: '12' } }]])
  } finally {
    vi.useRealTimers()
  }
})

test('closing the panel with no edit writes nothing', async () => {
  await openUbuntuEnvironment()
  await act(async () => root.unmount())
  expect(writes).toEqual([])
  root = createRoot(host)
})

test('the environment is edited as NAME=value lines', () => {
  expect(parseEnvLines('A=1\n# note\n\nB = two words\nbad-name=x\nC=a=b')).toEqual({
    A: '1',
    B: ' two words',
    C: 'a=b',
  })
  expect(formatEnvLines({ A: '1', C: 'a=b' })).toBe('A=1\nC=a=b')
})

test('a machine state reads in words', () => {
  const base = { id: 'wsl:Ubuntu', kind: 'wsl', label: 'WSL: Ubuntu', pathStyle: 'wsl' } as const
  expect(executionHostStateWords({ ...base, state: 'stopped' })).toBe('Stopped — starts when a workspace needs it')
  expect(
    executionHostStateWords({ ...base, state: 'unavailable', reason: 'This distribution is not installed.' }),
  ).toBe('This distribution is not installed.')
})

test('a distribution’s server connection is on Advanced, not in its detail on Machines', async () => {
  listing.hosts[1] = {
    ...listing.hosts[1],
    server: { state: 'ready', transport: 'stdio', reason: 'loopback did not work' },
  }
  fixtures.state.appSettings.hosts = { 'wsl:Ubuntu': { enabled: true, cliCommands: {}, env: {} } }
  await render()
  const disclosure = host.querySelector<HTMLElement>('[aria-label="WSL: Ubuntu details"]')
  await act(async () => disclosure!.click())
  expect(host.querySelector('[aria-label="Where chats in WSL: Ubuntu run"]')).toBeNull()
  expect(host.querySelector('[aria-label="Server connection, WSL: Ubuntu"]')).toBeNull()

  await act(async () => root.render(<WslServerConnectionRows />))
  expect(host.querySelector('[aria-label="Server connection, WSL: Ubuntu"]')).toBeTruthy()
  expect(host.textContent).toContain('Running, connected through the bridge. (loopback did not work)')
})

test('a distribution that is turned off has no server connection row', async () => {
  listing.hosts[1] = { ...listing.hosts[1], server: { state: 'ready', transport: 'loopback' } }
  fixtures.state.appSettings.hosts = { 'wsl:Ubuntu': { enabled: false, cliCommands: {}, env: {} } }
  await act(async () => root.render(<WslServerConnectionRows />))
  expect(host.querySelector('[aria-label="Server connection, WSL: Ubuntu"]')).toBeNull()
})

test('the server state is said in words, whatever it is', () => {
  expect(serverWords({ state: 'stopped' })).toMatch(/Starts with the first chat/u)
  expect(serverWords({ state: 'ready', transport: 'loopback' })).toBe('Running, connected directly.')
  expect(serverWords({ state: 'shut-down', reason: 'WSL was shut down.' })).toBe('WSL was shut down.')
  expect(serverWords({ state: 'unavailable' })).toBe('Not running.')
})

test('where containers can be made and adding an SSH machine both show in the desktop app, and neither in a browser tab', async () => {
  // A browser tab, which reaches no SSH machine or container.
  await render()
  expect(host.textContent).not.toContain('Add an SSH machine')
  expect(host.textContent).not.toContain('Containers')
  const api = (window as unknown as { api: Record<string, unknown> }).api
  api.sshEnvironmentsList = async () => []
  api.sshEnvironmentSuggestions = async () => []
  api.onSshEnvironmentsChanged = () => () => {}
  api.containerDockerStatus = async () => ({
    state: 'stopped',
    words: 'Colima is installed on this Mac, but it is stopped.',
    imageReady: false,
    canStart: 'colima',
  })
  const again = async () => {
    await act(async () => root.unmount())
    root = createRoot(host)
    await act(async () =>
      root.render(
        <ConfirmDialogProvider>
          <MachinesSettingsTab />
        </ConfirmDialogProvider>,
      ),
    )
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  // The desktop app: this computer says in one line whether it can make containers, stopped
  // Colima offers Start Colima, and an SSH machine can be added.
  api.containersEnabled = true
  await again()
  expect(host.textContent).toContain('Add an SSH machine')
  expect(host.textContent).not.toContain('New container')
  expect(host.textContent).toContain('Colima is installed but not running. Start it to make containers.')
  expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Start Colima')).toBe(true)

  // A policy that turns SSH machines off is said in place of adding one.
  managed.policy = { version: 1, organization: 'Acme', limits: { sshMachines: { enabled: false } } }
  try {
    await again()
    expect(host.textContent).not.toContain('Add an SSH machine')
    expect(host.textContent).toContain('Acme doesn’t let BuildDog connect to SSH machines from this computer.')
  } finally {
    managed.policy = null
  }

  // A place picked for new chats before stays listed, unless a policy turns containers off.
  const settings = fixtures.state.appSettings as Record<string, unknown>
  settings.newChatContainer = { kind: 'local' }
  try {
    await again()
    expect(host.textContent).toContain('New chats start')
    managed.policy = { version: 1, organization: 'Acme', limits: { containers: { enabled: false } } }
    await again()
    expect(host.textContent).not.toContain('New chats start')
  } finally {
    managed.policy = null
    delete settings.newChatContainer
  }
})

test('every machine but this one wears its mark, and the mark itself opens its name, kind and colour', async () => {
  const marks: Array<[string, unknown]> = []
  fixtures.state.appSettings.machineMarks = {}
  fixtures.state.setMachineMark = (id, mark) => {
    marks.push([id, mark])
    if (mark) fixtures.state.appSettings.machineMarks = { ...fixtures.state.appSettings.machineMarks, [id]: mark }
  }
  fixtures.state.appSettings.hosts = UBUNTU_ON
  await render()
  const rows = [...host.querySelectorAll('li')]
  const thisPc = rows.find((row) => (row.textContent ?? '').includes('This PC'))
  const ubuntu = rows.find((row) => (row.textContent ?? '').includes('WSL: Ubuntu'))
  expect(thisPc?.querySelector('[data-machine-mark]')).toBeNull()
  expect(thisPc?.querySelector('[aria-label^="Rename"]')).toBeNull()
  // No Change button beside the name: the mark is the control, with a pencil on it.
  expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Change')).toBe(false)
  const edit = ubuntu!.querySelector<HTMLButtonElement>('button[aria-label="Rename WSL: Ubuntu, or change its mark"]')
  expect(edit?.querySelector('[data-machine-mark]')?.getAttribute('data-machine-kind')).toBe('wsl')
  expect(edit?.querySelector('[data-machine-mark-edit]')?.getAttribute('aria-hidden')).toBe('true')
  await act(async () => edit!.click())
  // The mark opens the pickers, and not the row's detail as well.
  expect(host.querySelector('textarea[aria-label="WSL: Ubuntu environment"]')).toBeNull()
  const tower = document.querySelector<HTMLElement>('[data-machine-kind-choice="tower"]')
  expect(tower?.getAttribute('role')).toBe('radio')
  await act(async () => tower!.click())
  expect(marks).toEqual([['wsl:Ubuntu', { kind: 'tower' }]])
  const neutral = document.querySelector<HTMLElement>('[data-machine-colour-choice="neutral"]')
  await act(async () => neutral!.click())
  // This fake store does not re-render on a write, so only the colour is checked here.
  expect(marks[1]?.[0]).toBe('wsl:Ubuntu')
  expect((marks[1]?.[1] as { colour?: string }).colour).toBe('neutral')
  // A pick inside the pickers does not reach the row either.
  expect(host.querySelector('textarea[aria-label="WSL: Ubuntu environment"]')).toBeNull()
})

test('every machine is one list: a paired desktop and an SSH machine sit beside this PC, each saying how it stands', async () => {
  fixtures.state.appSettings.hosts = UBUNTU_ON
  others = [
    {
      environmentId: 'env-mini',
      displayName: 'mac-mini',
      routes: [{ kind: 'tailnet', connection: 'tnc_1' }],
      machine: { kind: 'paired', name: 'mac-mini' },
      descriptor: null,
      connection: { state: 'offline', detail: 'Not answering', lastReachedAt: null },
      compatibility: 'unknown',
    },
    {
      environmentId: 'env-old',
      displayName: 'old-box',
      routes: [{ kind: 'tailnet', connection: 'tnc_2' }],
      machine: { kind: 'paired', name: 'old-box' },
      descriptor: null,
      connection: { state: 'signed-out', detail: 'Access removed', lastReachedAt: null, remedy: 'Pair again' },
      compatibility: 'unknown',
    },
  ]
  let remote = 0
  await render(undefined, () => (remote += 1))
  const list = host.querySelector('[aria-label="Machines"]')
  const names = [...(list?.querySelectorAll('li') ?? [])].map((row) => row.textContent ?? '')
  expect(
    names.map((text) => ['This PC', 'WSL: Ubuntu', 'mac-mini', 'old-box'].find((name) => text.includes(name))),
  ).toEqual(['This PC', 'WSL: Ubuntu', 'mac-mini', 'old-box'])
  expect(names[0]).toContain('Always available')
  expect(names[1]).toContain('Running · WSL 2')
  expect(names[2]).toContain('Not answering')
  expect(names[3]).toContain('Access removed')
  // Retry asks the owner of that machine's best route; Pair again goes where pairings are made.
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Try again, mac-mini"]')!.click())
  expect(retries).toEqual(['tailnet:tnc_1'])
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Pair again, old-box"]')!.click())
  expect(remote).toBe(1)
})

test('an environment line that is not NAME=value is named and kept, not dropped', () => {
  expect(unreadableEnvLines('A=1\n# note\n\nbad-name=x\nexport B')).toEqual([
    { line: 4, text: 'bad-name=x' },
    { line: 5, text: 'export B' },
  ])
})

test('Refresh checks again each paired desktop that has not said which Studio it is', async () => {
  const paired = (environmentId: string | null, connection: string, name: string): EnvironmentEntry => ({
    environmentId,
    displayName: name,
    routes: [{ kind: 'tailnet', connection }],
    machine: { kind: 'paired', name },
    descriptor: null,
    connection: { state: 'up', detail: 'Connected', lastReachedAt: null },
    compatibility: 'unknown',
  })
  others = [paired('env-mini', 'tnc_1', 'mac-mini'), paired(null, 'tnc_2', 'build-box')]
  await render()
  listCalls.length = 0
  const refresh = host.querySelector<HTMLButtonElement>('button[aria-label="Check the machines again"]')!
  await act(async () => refresh.click())
  expect(retries).toEqual(['tailnet:tnc_2'])
  expect(listCalls).toEqual([{ all: true, refresh: true }])
})

test('Sign in on an SSH machine whose host key is not known yet connects it, so ssh can ask about the key', async () => {
  const api = (window as unknown as { api: Record<string, unknown> }).api
  // A background try in BatchMode stopped at the unknown host key: the machine waits on the person.
  const box = {
    id: 'm_box',
    label: 'build-box',
    destination: 'dev@build-box',
    resolved: { hostname: '192.0.2.10', user: 'dev', port: 22, proxyJump: null },
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
    addedAt: 0,
    state: 'needs-sign-in' as const,
    stateText: "build-box isn't a known host yet. Connect to check its fingerprint.",
    working: false,
    action: 'connect' as const,
    server: null,
    notes: [],
  }
  api.containersEnabled = true
  api.sshEnvironmentsList = async () => [box]
  api.sshEnvironmentSuggestions = async () => []
  api.onSshEnvironmentsChanged = () => () => {}
  api.containerDockerStatus = async () => ({ state: 'missing', words: '', imageReady: false, canStart: null })
  others = [
    {
      environmentId: null,
      displayName: 'build-box',
      routes: [{ kind: 'ssh', machine: 'm_box' }],
      machine: { kind: 'ssh', host: '192.0.2.10' },
      descriptor: null,
      connection: sshConnection(box),
      compatibility: 'unknown',
    },
  ]
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <MachinesSettingsTab />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const signIn = host.querySelector<HTMLElement>('[aria-label="Sign in, build-box"]')
  expect(signIn).not.toBeNull()
  // The person's click is the interactive connect: ssh asks about the key through Studio's dialog.
  await act(async () => signIn!.click())
  expect(retries).toEqual(['ssh:m_box'])
})

test('an SSH machine shows where it is reached once, under its name, and the list ends with the way to add one', async () => {
  const api = (window as unknown as { api: Record<string, unknown> }).api
  const box = {
    id: 'm_box',
    label: 'build-box',
    destination: 'build-box',
    resolved: { hostname: 'build-box.example.com', user: 'dev', port: 2222, proxyJump: null },
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
    addedAt: 0,
    state: 'installing' as const,
    stateText: 'Installing the BuildDog server…',
    working: true,
    action: null,
    server: null,
    notes: [],
  }
  api.containersEnabled = true
  api.sshEnvironmentsList = async () => [box]
  api.sshEnvironmentSuggestions = async () => []
  api.onSshEnvironmentsChanged = () => () => {}
  api.containerDockerStatus = async () => ({ state: 'missing', words: '', imageReady: false, canStart: null })
  others = [
    {
      environmentId: null,
      displayName: 'build-box',
      routes: [{ kind: 'ssh', machine: 'm_box' }],
      machine: { kind: 'ssh', host: 'build-box.example.com' },
      descriptor: null,
      connection: sshConnection(box),
      compatibility: 'unknown',
    },
  ]
  await render()
  const row = [...host.querySelectorAll('li')].find((each) => each.textContent?.includes('build-box'))!
  expect(row.textContent).toContain('dev@build-box.example.com:2222')
  expect(row.textContent).toContain('Installing the BuildDog server…')
  // Opened, the detail does not say the address a second time.
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="build-box details"]')!.click())
  expect(row.textContent!.split('dev@build-box.example.com:2222').length).toBe(2)
  // The list's last row opens the dialog that adds one.
  const add = [...host.querySelectorAll<HTMLButtonElement>('li button')].find(
    (each) => each.textContent === 'Add an SSH machine',
  )!
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => add.click())
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Add an SSH machine')
  expect(document.querySelector('input[aria-label="SSH host or alias"]')).not.toBeNull()
})

test("the places that another machine shares follow this device's machines, and an SSH machine that does not open shows what to set up", async () => {
  const api = (window as unknown as { api: Record<string, unknown> }).api
  const opened: unknown[] = []
  // The desktop app, where SSH machines and containers are main's.
  api.containersEnabled = true
  api.sshEnvironmentsList = async () => []
  api.sshEnvironmentSuggestions = async () => []
  api.onSshEnvironmentsChanged = () => () => {}
  api.containerDockerStatus = async () => ({ state: 'missing', words: '', imageReady: false, canStart: null })
  api.sshEnvironmentOpenLearned = async (place: unknown) => {
    opened.push(place)
    return { ok: false, reason: 'Couldn’t connect to build-box with this computer’s SSH: Permission denied.' }
  }
  others = [
    {
      environmentId: 'env-mini',
      displayName: 'mac-mini',
      routes: [{ kind: 'tailnet', connection: 'tnc_1' }],
      machine: { kind: 'paired', name: 'mac-mini' },
      descriptor: null,
      connection: { state: 'up', detail: 'Connected', lastReachedAt: null },
      compatibility: 'unknown',
    },
  ]
  fixtures.shared = {
    self: 'env-local',
    shared: {
      lists: [
        {
          addedBy: 'env-mini',
          at: 1,
          places: [
            { id: 'env-box', kind: 'ssh', name: 'build-box', addedAt: 1, ssh: 'build-box' },
            { id: 'env-linux', kind: 'tailnet', name: 'linux-server', addedAt: 1, tailnet: '192.0.2.3:7373' },
          ],
        },
      ],
      records: [],
    },
  }
  await render()
  const rows = [...(host.querySelector('[aria-label="Machines"]')?.querySelectorAll('li') ?? [])].map(
    (row) => row.textContent ?? '',
  )
  expect(rows.find((text) => text.includes('build-box'))).toContain(
    'mac-mini added it. It opens with this computer’s own SSH.',
  )
  // No machine here may introduce it, so the person is told to pair.
  expect(rows.find((text) => text.includes('linux-server'))).toContain('To open it, pair this device with it')
  const box = [...host.querySelectorAll<HTMLElement>('li button')].find((button) =>
    button.textContent?.includes('build-box'),
  )
  await act(async () => box!.click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(opened).toEqual([{ id: 'env-box', name: 'build-box', ssh: 'build-box' }])
  const screen = document.body.querySelector('[role="dialog"]')
  expect(screen?.textContent).toContain('Permission denied.')
  expect(screen?.textContent).toContain('ssh build-box')

  // Where a policy turns SSH machines off, the row says so, and there is nothing to press.
  managed.policy = { version: 1, organization: 'Acme', limits: { sshMachines: { enabled: false } } }
  try {
    await act(async () => root.unmount())
    root = createRoot(host)
    await render()
    const row = [...host.querySelectorAll('li')].find((each) => each.textContent?.includes('build-box'))
    expect(row?.textContent).toContain('Acme doesn’t let BuildDog connect to SSH machines from this computer.')
    expect([...(row?.querySelectorAll('button') ?? [])].some((each) => each.textContent?.includes('build-box'))).toBe(
      false,
    )
  } finally {
    managed.policy = null
  }
})

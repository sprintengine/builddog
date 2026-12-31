// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ExecutionHostId, ExecutionHostSettings } from '../../../../shared/execution-host'
import type { AgentsMachine, MachineCliAvailability } from './agentsMachine'
import type { WindowManagedPolicy } from '../../studio/managedPolicy'

const fixtures = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  managed: null as WindowManagedPolicy | null,
}))
vi.mock('../../studio/managedPolicy', async (original) => ({
  ...(await original<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => fixtures.managed,
}))
vi.mock('../../store/workspaceStore', () => ({
  useWorkspaceStore: Object.assign((select: (state: Record<string, unknown>) => unknown) => select(fixtures.state), {
    getState: () => fixtures.state,
  }),
}))

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))
const { agentSettingsDouble, resetAgentSettingsDouble } = await import('../../studio/agentSettings.double')
/** The window's Studio, as this suite answers for it. */
const studio = agentSettingsDouble as unknown as Record<string, unknown>
const { AgentClisSection, AgentsMachineSwitcher, useAgentCliRuns } = await import('./AgentClisSection')
const { useCliModelManifestStore } = await import('../../store/cliModelManifestStore')
const { __resetModelFavouritesForTest } = await import('../ui/modelFavourites')
// The model list's cases are about the CLI's list and the person's edits; the
// manifest's rows are pinned in src/shared/cli-model-catalog.test.ts.
useCliModelManifestStore.setState({
  manifest: { schemaVersion: 1, updatedAt: '2026-01-01T00:00:00.000Z', clis: {} },
})

// The panel holds the runs; so does this harness.
const NO_BADGES: ReadonlySet<string> = new Set()

const reloads = { count: 0 }

function Section({
  machine,
  availability,
  updateBadgeClis = NO_BADGES,
}: {
  machine: AgentsMachine
  availability: MachineCliAvailability | null
  updateBadgeClis?: ReadonlySet<string>
}) {
  const runs = useAgentCliRuns()
  return (
    <AgentClisSection
      machine={machine}
      machineAvailability={availability}
      onMachineReload={() => {
        reloads.count += 1
      }}
      showMachine
      runs={runs}
      updateBadgeClis={updateBadgeClis}
    />
  )
}

const plugin = (id: string, displayName: string) => ({
  id,
  kind: 'cli',
  displayName,
  binary: id,
  source: 'bundled',
})

const LOCAL: AgentsMachine = { id: 'local', label: 'This PC (Windows)' }
const UBUNTU: AgentsMachine = { id: 'wsl:Ubuntu', label: 'WSL: Ubuntu' }

let root: Root
let host: HTMLDivElement
const hostWrites: Array<[string, ExecutionHostSettings | null]> = []
const runtimeWrites: Array<[string, unknown]> = []
const methodCalls: unknown[][] = []
const updateCalls: unknown[][] = []
const availabilityReads: unknown[] = []
const advisoryReads: unknown[] = []

beforeEach(() => {
  fixtures.managed = null
  hostWrites.length = 0
  runtimeWrites.length = 0
  methodCalls.length = 0
  updateCalls.length = 0
  availabilityReads.length = 0
  advisoryReads.length = 0
  reloads.count = 0
  fixtures.state = {
    appSettings: {
      cliRuntimes: { claude: { command: '/usr/local/bin/claude' } },
      cliModelCatalog: {},
      hosts: { 'wsl:Ubuntu': { enabled: true, cliCommands: { codex: '/home/dev/.local/bin/codex' }, env: {} } },
    },
    setHostSettings: (id: string, settings: ExecutionHostSettings | null) => hostWrites.push([id, settings]),
    // Registry order: Claude Code, Codex, Gemini.
    pluginCatalogEntries: [plugin('claude', 'Claude Code'), plugin('codex', 'Codex'), plugin('gemini', 'Gemini')],
    pluginCatalogStatus: 'ready',
    pluginCatalogError: null,
    refreshPluginCatalog: async () => {},
    refreshCliAvailability: async (options: unknown) => void availabilityReads.push(options),
    // This PC has Gemini and Codex; Claude Code is not installed here.
    cliAvailability: {
      claude: { cli: 'claude', installed: false, resolvedPath: null, version: null },
      codex: { cli: 'codex', installed: true, resolvedPath: 'C:\\bin\\codex.exe', version: '0.40.0' },
      gemini: { cli: 'gemini', installed: true, resolvedPath: 'C:\\bin\\gemini.exe', version: '1.2.0' },
    },
    cliAvailabilityStatus: 'ready',
    cliAvailabilityError: null,
    cliVersionAdvisories: {},
    refreshCliVersionAdvisories: async (options: unknown) => void advisoryReads.push(options),
    checkCliVersions: false,
    setCliRuntime: (cli: string, update: unknown) => runtimeWrites.push([cli, update]),
    forgetCliModels: () => {},
    setCliModelCatalog: () => {},
  }
  ;(window as unknown as { api: Record<string, unknown> }).api = { platform: 'win32' }
  resetAgentSettingsDouble()
  Object.assign(studio, {
    cliInstallMethods: async (...args: unknown[]) => {
      methodCalls.push(args)
      return [
        {
          id: 'npm',
          label: 'npm (requires Node.js)',
          available: true,
          needs: null,
          recommended: true,
          commandPreview: 'npm install -g codex',
          platform: 'linux',
        },
      ]
    },
    cliUpdate: async (...args: unknown[]) => {
      updateCalls.push(args)
      return { ok: true, cli: args[0], installed: true, version: '0.41.0', resolvedPath: null, log: '', error: null }
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

// Ubuntu has Claude Code only.
const ubuntuProbe: MachineCliAvailability = {
  hostId: 'wsl:Ubuntu',
  map: {
    claude: { cli: 'claude', installed: true, resolvedPath: '/home/dev/.local/bin/claude', version: '2.0.1' },
    codex: { cli: 'codex', installed: false, resolvedPath: null, version: null },
    gemini: { cli: 'gemini', installed: false, resolvedPath: null, version: null },
  },
  status: 'ready',
  error: null,
  checkedAt: 1,
}

async function renderSection(
  machine: AgentsMachine,
  availability: MachineCliAvailability | null,
  updateBadgeClis?: ReadonlySet<string>,
): Promise<void> {
  await act(async () =>
    root.render(<Section machine={machine} availability={availability} updateBadgeClis={updateBadgeClis} />),
  )
}

function rowNames(): string[] {
  return Array.from(host.querySelectorAll('li')).map(
    (row) => row.querySelector('span.truncate.font-semibold')?.textContent ?? '',
  )
}

function nameSpan(name: string): HTMLElement {
  const span = Array.from(host.querySelectorAll<HTMLElement>('span.truncate.font-semibold')).find(
    (candidate) => candidate.textContent === name,
  )
  expect(span).toBeTruthy()
  return span!
}

async function openRow(name: string): Promise<void> {
  const chevron = host.querySelector<HTMLElement>(`[aria-label="${name} details"]`)
  expect(chevron).toBeTruthy()
  await act(async () => chevron!.click())
}

test('installed CLIs come first in registry order, and the missing ones follow, receded', async () => {
  await renderSection(LOCAL, null)
  expect(rowNames()).toEqual(['Codex', 'Gemini', 'Claude Code'])
  // Receded: the name drops to the muted ink, the state line says why in words.
  expect(nameSpan('Claude Code').className).toMatch(/text-\[color:var\(--text-muted\)\]/)
  expect(nameSpan('Codex').className).toMatch(/text-\[color:var\(--text-strong\)\]/)
  const claudeRow = nameSpan('Claude Code').closest('li')!
  expect(claudeRow.textContent).toContain('Not installed')
  // Still installable: dimming is contrast, not a disabled state.
  const install = Array.from(claudeRow.querySelectorAll('button')).find((button) => button.textContent === 'Install')
  expect(install).toBeTruthy()
  expect(install!.disabled).toBe(false)
  // ...and quiet: the outline secondary, not an accent fill pulling the eye back.
  expect(install!.className).toMatch(/bg-\[color:var\(--composer-surface\)\]/)
  expect(install!.className).not.toMatch(/bg-\[color:var\(--accent-primary\)\]/)
  // The mark recedes with the name; a present CLI's keeps its ink.
  expect(claudeRow.querySelector('svg')?.getAttribute('class')).toMatch(/text-\[color:var\(--text-muted\)\]/)
  const codexRow = nameSpan('Codex').closest('li')!
  expect(codexRow.querySelector('svg')?.getAttribute('class')).toMatch(/text-\[color:var\(--text-default\)\]/)
  expect(claudeRow.querySelector('[aria-disabled]')).toBe(null)
})

test('a probe that never answered is not absence, and does not move a row down', async () => {
  ;(fixtures.state as { cliAvailability: Record<string, unknown> }).cliAvailability = {
    codex: { cli: 'codex', installed: false, resolvedPath: null, version: null },
  }
  await renderSection(LOCAL, null)
  expect(rowNames()).toEqual(['Claude Code', 'Gemini', 'Codex'])
  expect(nameSpan('Claude Code').className).toMatch(/text-\[color:var\(--text-strong\)\]/)
})

test('switching machines shows that machine’s CLIs and its own command overrides', async () => {
  await renderSection(LOCAL, null)
  await openRow('Codex')
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Codex command override"]')).toBeTruthy()

  await renderSection(UBUNTU, ubuntuProbe)
  // Ubuntu's answer, not this PC's: Claude Code is the one installed there.
  expect(rowNames()).toEqual(['Claude Code', 'Codex', 'Gemini'])
  const claudeRow = nameSpan('Claude Code').closest('li')!
  expect(claudeRow.textContent).toContain('2.0.1')
  expect(claudeRow.textContent).toContain('WSL: Ubuntu')
  expect(nameSpan('Codex').className).toMatch(/text-\[color:var\(--text-muted\)\]/)
  // The open row belonged to the other machine, and closed with it.
  expect(host.querySelector('input[aria-label^="Codex command override"]')).toBe(null)

  await openRow('Codex')
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Codex command override on WSL: Ubuntu"]')
  expect(field).toBeTruthy()
  expect(field!.value).toBe('/home/dev/.local/bin/codex')
  // Its installers are looked up on that machine, with its command.
  expect(methodCalls.at(-1)).toEqual(['codex', { command: '/home/dev/.local/bin/codex', hostId: 'wsl:Ubuntu' }])
  // Only what is the machine's: the CLI-wide rows stay with this PC.
  expect(host.querySelector('section[aria-label^="Models for"]')).toBe(null)

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, '/opt/codex')
    field!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  // Not on each letter: half of a path is not a command to look for.
  expect(hostWrites).toEqual([])
  await act(async () => field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(hostWrites).toEqual([['wsl:Ubuntu', { enabled: true, cliCommands: { codex: '/opt/codex' }, env: {} }]])
  expect(runtimeWrites).toEqual([])
})

test('a failed install says why under its row on that machine, with nothing opened, and the list keeps its order', async () => {
  const installs: unknown[][] = []
  const answers = [
    { ok: false, installed: false, version: null, resolvedPath: null, problem: 'no_connection', log: '', error: 'x' },
    { ok: true, installed: true, version: '0.41.0', resolvedPath: '/home/dev/.local/bin/gemini', log: '', error: null },
  ]
  Object.assign(studio, {
    cliInstall: async (...args: unknown[]) => {
      installs.push(args)
      return { cli: 'gemini', ...answers.shift() }
    },
  })
  await renderSection(UBUNTU, ubuntuProbe)
  const row = () => nameSpan('Gemini').closest('li')!
  const press = (label: string) =>
    act(async () =>
      Array.from(row().querySelectorAll('button'))
        .find((each) => each.textContent === label)!
        .click(),
    )
  await press('Install')
  expect(installs).toEqual([
    [
      { cli: 'gemini', methodId: 'npm' },
      { command: '', hostId: 'wsl:Ubuntu' },
    ],
  ])
  expect(row().querySelector('[role="alert"]')?.textContent).toContain('couldn’t reach the download site')
  expect(host.querySelector('[aria-expanded="true"]')).toBe(null)
  expect(reloads.count).toBe(0)

  await press('Try again')
  expect(row().textContent).toContain('Gemini 0.41.0 is installed.')
  // The path that it was put at is kept for that machine, whose list is read again.
  expect(hostWrites.at(-1)).toEqual([
    'wsl:Ubuntu',
    {
      enabled: true,
      cliCommands: { codex: '/home/dev/.local/bin/codex', gemini: '/home/dev/.local/bin/gemini' },
      env: {},
    },
  ])
  expect(reloads.count).toBe(1)
  expect(rowNames()).toEqual(['Claude Code', 'Codex', 'Gemini'])
})

test('this PC’s override still writes the CLI runtime, as it always did', async () => {
  await renderSection(LOCAL, null)
  await openRow('Claude Code')
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Claude Code command override"]')
  expect(field!.value).toBe('/usr/local/bin/claude')
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, 'claude-dev')
    field!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(runtimeWrites).toEqual([])
  await act(async () => field!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  expect(runtimeWrites).toEqual([['claude', { command: 'claude-dev' }]])
  expect(hostWrites).toEqual([])
})

test('an open row keeps its place when its own probe answers "missing"', async () => {
  await renderSection(LOCAL, null)
  await openRow('Codex')
  // A half-typed override probes as missing; the row being edited stays put.
  ;(fixtures.state as { cliAvailability: Record<string, unknown> }).cliAvailability = {
    ...(fixtures.state as { cliAvailability: Record<string, unknown> }).cliAvailability,
    codex: { cli: 'codex', installed: false, resolvedPath: null, version: null },
  }
  await renderSection(LOCAL, null)
  expect(rowNames()).toEqual(['Codex', 'Gemini', 'Claude Code'])
  expect(host.querySelector('input[aria-label="Codex command override"]')).toBeTruthy()
  // Closed, the list takes its order again.
  await openRow('Codex')
  expect(rowNames()).toEqual(['Gemini', 'Claude Code', 'Codex'])
})

test('a WSL probe that failed is said once, naming the machine', async () => {
  await renderSection(UBUNTU, { ...ubuntuProbe, map: {}, status: 'error', error: 'wsl.exe timed out', checkedAt: null })
  expect(host.textContent).toContain(
    'Couldn’t check which agents are installed on WSL: Ubuntu: It took too long to answer.',
  )
})

test('a WSL machine still being asked reads as checking, not as missing', async () => {
  await renderSection(UBUNTU, { ...ubuntuProbe, map: {}, status: 'loading', checkedAt: null })
  expect(host.textContent).toContain('Checking…')
  expect(host.textContent).not.toContain('Not installed')
})

// ---------------------------------------------------------------------------
// CLI updates (owner ruling 2026-09-25)
// ---------------------------------------------------------------------------

function behind(cli: string, hostId: ExecutionHostId, currentVersion: string) {
  return {
    cli,
    hostId,
    status: 'behind_latest',
    currentVersion,
    latestVersion: '0.41.0',
    updateCommand: null,
    checkedAt: '2026-09-25T00:00:00.000Z',
  }
}

function behindCodex(): void {
  Object.assign(fixtures.state, {
    checkCliVersions: true,
    cliVersionAdvisories: { local: { codex: behind('codex', 'local', '0.40.0') } },
  })
}

test('a CLI with a newer release wears its count beside its Update button', async () => {
  behindCodex()
  await renderSection(LOCAL, null, new Set(['codex']))
  const codexRow = nameSpan('Codex').closest('li')!
  const update = Array.from(codexRow.querySelectorAll('button')).find((button) => button.textContent === 'Update now')
  expect(update).toBeTruthy()
  const badge = codexRow.querySelector('[role="status"][aria-label="Codex update available: 0.41.0"]')
  expect(badge?.textContent).toBe('1')
  // Beside the button, not on the mark: the two share one wrapper.
  expect(badge?.parentElement).toBe(update!.parentElement)
  // Named, never colour alone — and only on the row that is behind.
  const geminiRow = nameSpan('Gemini').closest('li')!
  expect(geminiRow.querySelector('[role="status"]')).toBe(null)
})

test('a dismissed update keeps its Update button and loses only the badge', async () => {
  behindCodex()
  await renderSection(LOCAL, null, new Set())
  const codexRow = nameSpan('Codex').closest('li')!
  expect(Array.from(codexRow.querySelectorAll('button')).some((button) => button.textContent === 'Update now')).toBe(
    true,
  )
  expect(codexRow.querySelector('[role="status"]')).toBe(null)
})

test('this PC’s update runs this PC’s command and reads the result back without a re-scan', async () => {
  behindCodex()
  await renderSection(LOCAL, null, new Set(['codex']))
  const codexRow = nameSpan('Codex').closest('li')!
  const update = Array.from(codexRow.querySelectorAll('button')).find((button) => button.textContent === 'Update now')
  await act(async () => update!.click())
  expect(updateCalls).toEqual([['codex', { command: '' }]])
  // Main recorded what the update found; nothing here forces a probe.
  expect(availabilityReads).toEqual([{ cliRuntimes: { claude: { command: '/usr/local/bin/claude' } } }])
  expect(advisoryReads).toEqual([undefined])
  expect(reloads.count).toBe(0)
})

test('a WSL machine’s own advisories: its rows offer Update, wear their badge, and update on that machine', async () => {
  Object.assign(fixtures.state, {
    checkCliVersions: true,
    cliVersionAdvisories: {
      // This PC's codex is behind; that is not Ubuntu's news.
      local: { codex: behind('codex', 'local', '0.40.0') },
      'wsl:Ubuntu': { claude: behind('claude', 'wsl:Ubuntu', '2.0.1') },
    },
  })
  await renderSection(UBUNTU, ubuntuProbe, new Set(['claude']))
  const claudeRow = nameSpan('Claude Code').closest('li')!
  expect(claudeRow.textContent).toContain('Update available · 0.41.0')
  expect(claudeRow.querySelector('[role="status"][aria-label="Claude Code update available: 0.41.0"]')).toBeTruthy()
  const buttons = Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === 'Update now')
  expect(buttons).toHaveLength(1)
  // Codex is not installed on Ubuntu, so this PC's advisory for it does not leak in.
  expect(nameSpan('Codex').closest('li')!.textContent).not.toContain('available')

  await act(async () => buttons[0].click())
  expect(updateCalls).toEqual([['claude', { command: '', hostId: 'wsl:Ubuntu' }]])
  expect(reloads.count).toBe(1)
  // This PC's list is not read again for a WSL update.
  expect(availabilityReads).toEqual([])
})

// ---------------------------------------------------------------------------
// The switcher
// ---------------------------------------------------------------------------

async function renderSwitcher(machines: AgentsMachine[], onChange: (id: ExecutionHostId) => void): Promise<void> {
  await act(async () => root.render(<AgentsMachineSwitcher machines={machines} value="local" onChange={onChange} />))
}

test('one machine draws no switcher at all', async () => {
  await renderSwitcher([LOCAL], () => {})
  expect(host.innerHTML).toBe('')
})

test('two machines draw the segmented control, and a pick names the machine', async () => {
  const picks: ExecutionHostId[] = []
  await renderSwitcher([LOCAL, UBUNTU], (id) => picks.push(id))
  const group = host.querySelector('[role="radiogroup"][aria-label="Machine"]')
  expect(group).toBeTruthy()
  const options = Array.from(group!.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
  expect(options.map((option) => option.textContent)).toEqual(['This PC (Windows)', 'WSL: Ubuntu'])
  expect(options[0].getAttribute('aria-checked')).toBe('true')
  await act(async () => options[1].click())
  expect(picks).toEqual(['wsl:Ubuntu'])
})

test('each machine with a CLI update wears its own count on its segment', async () => {
  await act(async () =>
    root.render(
      <AgentsMachineSwitcher
        machines={[LOCAL, UBUNTU]}
        value="wsl:Ubuntu"
        onChange={() => {}}
        badges={{
          local: {
            count: 2,
            tone: 'accent',
            label: 'Agents: 2 CLI updates available',
            detail: '2 CLI updates available',
          },
          'wsl:Ubuntu': {
            count: 1,
            tone: 'accent',
            label: 'Agents: 1 CLI update available',
            detail: '1 CLI update available',
          },
        }}
      />,
    ),
  )
  const options = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
  expect(options[0].getAttribute('aria-label')).toBe('This PC (Windows), 2 CLI updates available')
  expect(options[0].querySelector('[role="status"]')?.textContent).toBe('2')
  expect(options[1].getAttribute('aria-label')).toBe('WSL: Ubuntu, 1 CLI update available')
  expect(options[1].querySelector('[role="status"]')?.textContent).toBe('1')
})

test('the bare shell row shows no version, not the shell banner', async () => {
  fixtures.state = {
    ...fixtures.state,
    pluginCatalogEntries: [plugin('codex', 'Codex'), plugin('generic-shell', 'Generic Shell')],
    cliAvailability: {
      codex: { cli: 'codex', installed: true, resolvedPath: 'C:\\bin\\codex.exe', version: '0.40.0' },
      'generic-shell': {
        cli: 'generic-shell',
        installed: true,
        resolvedPath: '/bin/sh',
        version: 'GNU bash, version 3.2.57(1)-release (arm64-apple-darwin)',
      },
    },
  }
  await renderSection(LOCAL, null)
  expect(host.textContent).toContain('0.40.0')
  expect(host.textContent).not.toContain('GNU bash')
})

// The model list, against a CLI that declares a model selection and has reported one model.
function withModels(overrides: Record<string, unknown> = {}): void {
  fixtures.state = {
    ...fixtures.state,
    pluginCatalogEntries: [
      {
        ...plugin('codex', 'Codex'),
        modelSelection: { allowCustomId: true },
      },
    ],
    appSettings: {
      ...(fixtures.state.appSettings as Record<string, unknown>),
      cliRuntimes: { codex: { command: 'codex', ...overrides } },
      // What Codex reported about itself, a while ago.
      cliModelCatalog: {
        codex: {
          models: [{ id: 'listed-1', displayName: 'Listed One' }],
          fetchedAt: '2026-01-01T00:00:00Z',
          source: 'argv-probe',
        },
      },
    },
  }
}

const forgotten: unknown[][] = []

async function openModels(): Promise<HTMLElement> {
  fixtures.state.forgetCliModels = (...args: unknown[]) => void forgotten.push(args)
  await renderSection(LOCAL, null)
  await openRow('Codex')
  const section = host.querySelector<HTMLElement>('section[aria-label="Models for Codex"]')
  expect(section).toBeTruthy()
  return section!
}

async function typeModel(section: HTMLElement, value: string): Promise<void> {
  const open = Array.from(section.querySelectorAll('button')).find((button) => button.textContent === '+ Custom model')
  if (open) await act(async () => open.click())
  const field = section.querySelector<HTMLInputElement>('input[aria-label="Add a model id for Codex"]')!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const add = Array.from(section.querySelectorAll('button')).find((button) => button.textContent === 'Add')!
  await act(async () => add.click())
}

const visibility = (section: HTMLElement, name: string) =>
  section.querySelector<HTMLElement>(`[role="switch"][aria-label="Show ${name} in the model picker"]`)

test('a typed model is written to the CLI’s runtime, trimmed', async () => {
  withModels()
  await typeModel(await openModels(), '  gpt-typed  ')
  expect(runtimeWrites).toEqual([['codex', { models: ['gpt-typed'], removedModels: [] }]])
})

test('a duplicate is refused where it was typed, and writes nothing', async () => {
  withModels()
  const section = await openModels()
  await typeModel(section, 'listed-1')
  expect(section.textContent).toContain("listed-1 is already in Codex's list.")
  expect(runtimeWrites).toEqual([])
})

test('hiding a listed model remembers it and retires it as a launch default', async () => {
  withModels()
  forgotten.length = 0
  const section = await openModels()
  expect(section.textContent).toContain('1 model')
  await act(async () => visibility(section, 'Listed One')!.click())
  expect(runtimeWrites).toEqual([['codex', { models: [], removedModels: ['listed-1'] }]])
  expect(forgotten).toEqual([['codex', ['listed-1']]])
})

test('hiding the model new chats start with says what they will use instead', async () => {
  withModels()
  ;(fixtures.state.appSettings as Record<string, unknown>).lastSelectedAgentModel = { cli: 'codex', model: 'listed-1' }
  const section = await openModels()
  expect(section.textContent).toContain('New chats')
  await act(async () => visibility(section, 'Listed One')!.click())
  expect(section.textContent).toContain("New Codex chats will now use Codex's own default model.")
})

test('a model hidden before the list had switches stays hidden, dimmed under its own heading, and comes back', async () => {
  withModels({ removedModels: ['listed-1'] })
  const section = await openModels()
  expect(section.textContent).toContain('1 model · 1 hidden')
  const hidden = section.querySelector<HTMLElement>('ul[aria-label="Hidden from picker"]')
  expect(hidden?.textContent).toContain('Listed One')
  const toggle = visibility(section, 'Listed One')!
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await act(async () => toggle.click())
  expect(runtimeWrites).toEqual([['codex', { models: [], removedModels: [] }]])
})

test('a custom model wears its tag and is the only kind with edit and remove', async () => {
  withModels({ models: ['mine'] })
  const section = await openModels()
  expect(section.querySelector('button[aria-label="Edit mine"]')).toBeTruthy()
  expect(section.querySelector('button[aria-label="Edit listed-1"]')).toBe(null)
  expect(section.textContent).toContain('custom')
  await act(async () =>
    section.querySelector<HTMLElement>('button[aria-label="Remove mine from Codex models"]')!.click(),
  )
  expect(runtimeWrites).toEqual([['codex', { models: [], removedModels: [] }]])
})

test('a star is the model picker’s own, and a starred model leads under Favourites', async () => {
  window.localStorage.clear()
  __resetModelFavouritesForTest()
  withModels({ models: ['mine'] })
  const section = await openModels()
  await act(async () => section.querySelector<HTMLElement>('button[aria-label="Add mine to favourites"]')!.click())
  expect(JSON.parse(window.localStorage.getItem('builddog.model-favourites') ?? '[]')).toEqual(['codex:mine'])
  expect(section.querySelector('ul[aria-label="Favourites"]')?.textContent).toContain('mine')
  expect(section.textContent).toContain('2 models · 1 favourite')
  window.localStorage.clear()
  __resetModelFavouritesForTest()
})

test('the filter narrows every group', async () => {
  withModels({ models: ['mine'] })
  const section = await openModels()
  const field = section.querySelector<HTMLInputElement>('input[aria-label="Filter Codex models"]')!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, 'listed')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(section.textContent).toContain('Listed One')
  expect(section.querySelector('button[aria-label="Edit mine"]')).toBe(null)
})

test('a Refresh that fails says so over the list and points at typing, asking only that CLI', async () => {
  withModels()
  const calls: unknown[] = []
  studio.cliModelsDiscover = async (input: unknown) => {
    calls.push(input)
    return {
      entries: [{ cli: 'codex', catalog: null, error: 'Codex listed no models.' }],
      startedAt: '',
      finishedAt: '',
    }
  }
  const section = await openModels()
  const refresh = Array.from(section.querySelectorAll('button')).find((button) => button.textContent === 'Refresh')!
  await act(async () => refresh.click())
  expect(section.textContent).toContain("Codex didn't list its models.")
  expect(section.textContent).toContain('To use another model, type its id.')
  expect((calls[0] as { clis: string[]; force: boolean }).clis).toEqual(['codex'])
  // Nothing was lost: the CLI's last list is still shown and a custom id can still be added.
  expect(section.textContent).toContain('Listed One')
  expect(Array.from(section.querySelectorAll('button')).some((b) => b.textContent === '+ Custom model')).toBe(true)
})

test('a Refresh that skipped the CLI says why, where it used to say nothing', async () => {
  withModels()
  studio.cliModelsDiscover = async () => ({
    entries: [{ cli: 'codex', catalog: null, skipped: 'not-installed' }],
    startedAt: '',
    finishedAt: '',
  })
  const section = await openModels()
  const refresh = Array.from(section.querySelectorAll('button')).find((button) => button.textContent === 'Refresh')!
  await act(async () => refresh.click())
  expect(section.textContent).toContain("Codex isn't installed on this machine.")
})

test('an agent that the policy refuses is listed only where it is installed, with the reason and nothing to press', async () => {
  fixtures.managed = {
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['gemini'] } } },
    organization: 'Acme',
    supportUrl: null,
  }
  await renderSection(LOCAL, null)
  // Claude Code isn't installed on this PC, so it isn't offered.
  expect(rowNames()).toEqual(['Codex', 'Gemini'])
  const codex = nameSpan('Codex').closest('li')!
  expect(codex.textContent).toContain('Acme doesn’t allow this agent on this computer.')
  expect(codex.querySelector('button')).toBeNull()
  expect(nameSpan('Gemini').closest('li')!.textContent).not.toContain('Acme')
})

test('where the policy lets BuildDog install nothing, the page says so and no row offers to', async () => {
  fixtures.managed = {
    policy: { version: 1, organization: 'Acme', limits: { installs: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  await renderSection(LOCAL, null)
  expect(host.textContent).toContain('Acme doesn’t let BuildDog install or update programs on this machine.')
  const claude = nameSpan('Claude Code').closest('li')!
  expect([...claude.querySelectorAll('button')].some((each) => each.textContent === 'Install')).toBe(false)
})

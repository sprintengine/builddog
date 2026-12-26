// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Workspace, WorkspaceWindowState } from '../../../../shared/workspace'
import { ownChatKey, ownChatView } from '../../../../shared/chat-views.test-helper'

vi.mock('../../studio/agentSkills', () => import('../../studio/agentSkills.double'))
vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))
vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

// The Extensions page as the window mounts it (owner, 2026-12-03): one page,
// five filters and a search, the installed extensions with Open, this
// machine's MCP servers with their switches and, where the chat beside the
// page can, Sign in or Retry. Browse plugins and skills opens the catalogue in the same
// main area. It renders against the real module registry and the real store;
// only the window's Studio is a double.

let machines = ['local']
;(window as unknown as { api: unknown }).api = new Proxy(
  {},
  {
    get(_target, key) {
      if (key === 'platform') return 'darwin'
      if (key === 'hostsList') return async () => ({ hosts: machines.map((id) => ({ id })), wsl: null })
      if (typeof key !== 'string') return undefined
      // Only the subscriptions: a Studio call answered here would be taken
      // ahead of the double's.
      return key.startsWith('on') ? () => () => {} : undefined
    },
  },
)
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { agentSkillsDouble, resetAgentSkillsDouble } = await import('../../studio/agentSkills.double')
const { agentSettingsDouble, resetAgentSettingsDouble } = await import('../../studio/agentSettings.double')
const { default: ExtensionsPage } = await import('./ExtensionsPage')
const { EXTENSIONS_CATALOGUE_SURFACE_ID } = await import('../workspace/extensionsPage')
const { useWorkspaceStore } = await import('../../store/workspaceStore')
const { windowChatView } = await import('../../store/windowChatViews')
const { lendChatMcpReach } = await import('../panels/agentChat/chatMcpReach')
const { consumePendingExtensionsSurfaceTarget } =
  await import('../workspace/globalSurface/extensions/extensionsSurfaceTarget')
const { getRendererHost } = await import('../../modules')

// No bundled module brings a door of its own any more, so a bundled module
// lends one here: the page lists it under Extensions as it lists an installed
// extension's door.
getRendererHost()
  .hostFor('git')
  .registerGlobalSurface({ id: 'probe-door', label: 'Probe', Component: () => null })

let root: Root
let host: HTMLDivElement
let takeBack: (() => void) | null = null

const chat = {
  id: 'w1',
  name: 'Alpha',
  mode: 'standard',
  folderPath: '/Users/dev/proj',
  createdAt: 1,
} as unknown as Workspace
const windowState: WorkspaceWindowState = {
  id: 'win1',
  kind: 'primary',
  chats: [ownChatKey('w1')],
  activeChat: ownChatKey('w1'),
  bounds: null,
  isMaximized: false,
  displayId: null,
  createdAt: 1,
  lastFocusedAt: 1,
}
const server = (id: string, name: string, enabled = true) => ({
  id,
  name,
  enabled,
  transport: 'stdio' as const,
  command: 'npx',
  clients: ['claude'],
  scope: 'user' as const,
  source: 'custom' as const,
  riskLevel: 'local-command' as const,
})

beforeEach(() => {
  machines = ['local']
  resetAgentSkillsDouble()
  resetAgentSettingsDouble()
  agentSkillsDouble.workspaceSkillsList = async () => ({
    ok: true,
    skills: [
      {
        id: 'file-pr',
        name: 'file-pr',
        description: 'File a pull request that leads with the problem',
        source: 'custom',
        harnesses: ['claude'],
        installState: 'installed',
      },
    ],
  })
  agentSkillsDouble.agentCapabilities = async () => ({
    ok: true,
    support: 'native',
    harnessId: 'claude',
    skills: [],
    servers: [{ id: 'linear', transport: 'stdio', scope: 'user', status: 'needs-auth' }],
    diagnostics: [],
  })
  const appSettings = useWorkspaceStore.getState().appSettings
  useWorkspaceStore.setState({
    workspaces: [chat],
    chatViews: [windowChatView(ownChatView('w1'))],
    activeChat: ownChatKey('w1'),
    primaryWorkspaceWindowId: 'win1',
    workspaceWindows: [windowState],
    activeGlobalSurface: 'extensions-home',
    activeModalSurface: null,
    // The store holds the page's filter and search, so each test starts clean.
    extensionsPage: { filter: 'all', query: '' },
    appSettings: {
      ...appSettings,
      mcp: {
        syncEnabled: true,
        servers: { playwright: server('playwright', 'Playwright'), linear: server('linear', 'Linear') },
      },
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  takeBack?.()
  takeBack = null
  await act(async () => root.unmount())
  host.remove()
  consumePendingExtensionsSurfaceTarget()
})

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

async function render(): Promise<void> {
  await act(async () => root.render(<ExtensionsPage />))
  await settle()
}

const button = (name: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll('button')].find(
    (candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent?.trim()) === name,
  )
  if (!found) throw new Error(`no button "${name}"`)
  return found as HTMLButtonElement
}
const filter = (name: string): HTMLElement => {
  const found = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent?.startsWith(name))
  if (!found) throw new Error(`no filter "${name}"`)
  return found
}
const sections = (): string[] =>
  [...host.querySelectorAll('#extensions-page-list section[aria-label]')].map(
    (section) => section.getAttribute('aria-label') ?? '',
  )

test('All lists each kind, and Open opens an extension in the main area', async () => {
  await render()
  expect(sections()).toEqual(['Extensions', 'Plugins', 'MCP servers', 'Skills'])
  expect(filter('All').getAttribute('aria-selected')).toBe('true')
  expect(filter('MCP servers').textContent).toContain('3')
  await act(async () => button('Open Probe').click())
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe('probe-door')
  expect(useWorkspaceStore.getState().activeModalSurface).toBeNull()
})

test('a filter shows its kind alone, and an empty kind says what it is and leads to where one is found', async () => {
  await render()
  await act(async () => filter('MCP servers').click())
  expect(filter('MCP servers').getAttribute('aria-selected')).toBe('true')
  expect(sections()).toEqual(['MCP servers'])
  await act(async () => filter('Plugins').click())
  expect(sections()).toEqual(['Plugins'])
  expect(host.textContent).toContain('A plugin is a set of skills and MCP servers')
  await act(async () => button('Browse plugins').click())
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe(EXTENSIONS_CATALOGUE_SURFACE_ID)
})

test('the search reads every kind and says when nothing matches', async () => {
  await render()
  const field = host.querySelector('input') as HTMLInputElement
  const type = async (text: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await type('pull request')
  expect(sections()).toEqual(['Skills'])
  await type('zzzz')
  expect(sections()).toEqual([])
  expect(host.textContent).toContain('Nothing matches “zzzz”.')
})

test('a server switches off with its switch, and one that needs signing in offers Sign in through the chat', async () => {
  const run = vi.fn(async () => ({ ok: true as const }))
  takeBack = lendChatMcpReach('w1', {
    workspaceRoot: '/Users/dev/proj',
    cli: 'claude',
    actions: { available: ['sign-in', 'reconnect'], run },
  })
  await render()
  expect(host.textContent).toContain('Needs sign-in')
  await act(async () => button('Use Playwright').click())
  expect(useWorkspaceStore.getState().appSettings.mcp?.servers.playwright?.enabled).toBe(false)
  await act(async () => button('Sign in').click())
  await settle()
  expect(run).toHaveBeenCalledWith('linear', 'sign-in')
})

test('with no chat able to act, a server says how it is and offers nothing it cannot do', async () => {
  takeBack = lendChatMcpReach('w1', { workspaceRoot: '/Users/dev/proj', cli: 'claude' })
  await render()
  expect(host.textContent).toContain('Needs sign-in')
  expect([...host.querySelectorAll('button')].some((candidate) => candidate.textContent === 'Sign in')).toBe(false)
})

test('Browse plugins and skills and a skill open the catalogue page, landed where they asked', async () => {
  await render()
  await act(async () => button('Show details for file-pr').click())
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe('extensions')
  expect(consumePendingExtensionsSurfaceTarget()).toEqual({ view: 'skills', installed: true })
  act(() => useWorkspaceStore.getState().openGlobalSurface('extensions-home'))
  await act(async () => button('Browse plugins and skills').click())
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe('extensions')
  expect(useWorkspaceStore.getState().activeModalSurface).toBeNull()
})

test('with no project on this machine beside the page, Plugins says where plugins are read', async () => {
  useWorkspaceStore.setState({ workspaces: [{ ...chat, folderPath: '' } as Workspace] })
  await render()
  await act(async () => filter('Plugins').click())
  expect(host.textContent).toContain('Open a chat in a project to see what is installed there.')
})

test('a server only the CLI knows, switched off, is turned on through the chat', async () => {
  agentSkillsDouble.agentCapabilities = async () => ({
    ok: true,
    support: 'native',
    harnessId: 'claude',
    skills: [],
    servers: [{ id: 'figma', transport: 'http', scope: 'session', status: 'disabled' }],
    diagnostics: [],
  })
  const run = vi.fn(async () => ({ ok: true as const }))
  takeBack = lendChatMcpReach('w1', {
    workspaceRoot: '/Users/dev/proj',
    cli: 'claude',
    actions: { available: ['enable', 'sign-in'], run },
  })
  await render()
  await act(async () => button('Turn on').click())
  await settle()
  expect(run).toHaveBeenCalledWith('figma', 'enable')
})

test("a skill from a plugin wears its plugin's mark, and one made by hand the glyph its name picks", async () => {
  agentSkillsDouble.workspaceSkillsList = async () => ({
    ok: true,
    skills: [
      {
        id: 'send',
        name: 'send',
        source: 'custom',
        harnesses: ['claude'],
        installState: 'installed',
        sourceId: 'github:acme/plugins',
        pluginArtwork: { icon: '🛰️' },
      },
      { id: 'notes', name: 'notes', source: 'custom', harnesses: ['claude'], installState: 'installed' },
    ],
  })
  await render()
  const row = (name: string) =>
    [...host.querySelectorAll<HTMLElement>('#extensions-page-list section[aria-label="Skills"] li')].find((item) =>
      item.textContent?.includes(name),
    )
  const send = row('send')
  expect(send).toBeTruthy()
  expect(send!.querySelector('[data-skill-glyph]')).toBeNull()
  expect(send!.textContent).toContain('🛰️')
  expect(row('notes')!.querySelector('[data-skill-glyph]')).not.toBeNull()
})

const box = (label: string): HTMLInputElement => {
  const named = [...host.querySelectorAll('label')].find((each) => each.textContent?.trim() === label)?.htmlFor
  const found = named ? document.getElementById(named) : host.querySelector(`input[aria-label="${label}"]`)
  if (!found) throw new Error(`no box "${label}"`)
  return found as HTMLInputElement
}
const type = async (label: string, text: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(label), text)
    box(label).dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('a server is added in a form on the page, where a new value is a secret unless the person says otherwise', async () => {
  const saved: unknown[] = []
  agentSettingsDouble.mcpServersSave = async (input) => {
    saved.push(input)
    return saved.length === 1
      ? { ok: false, message: 'A quote in the arguments is never closed.' }
      : { ok: true, id: 'docs' }
  }
  await render()
  await act(async () => button('Add a server').click())
  await type('Name', 'Docs')
  await type('Command or web address', 'npx')
  await type('Arguments', '-y "docs')
  await act(async () => button('Add a variable').click())
  await act(async () => host.querySelectorAll<HTMLInputElement>('input[aria-label="Name"]')[0]!.focus())
  const name = host.querySelector('input[aria-label="Name"]') as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'KEY')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await type('Value of KEY', 'made-up')
  expect(box('Value of KEY').type).toBe('password')
  await act(async () => button('Add server').click())
  await settle()
  expect(host.textContent).toContain('A quote in the arguments is never closed.')
  await act(async () => box('Keep KEY secret').click())
  expect(box('Value of KEY').type).toBe('text')
  await type('Arguments', '-y "docs"')
  await act(async () => button('Add server').click())
  await settle()
  const input = { name: 'Docs', command: 'npx', headers: [] }
  expect(saved).toEqual([
    { ...input, argsLine: '-y "docs', env: [{ name: 'KEY', value: 'made-up', secret: true }] },
    { ...input, argsLine: '-y "docs"', env: [{ name: 'KEY', value: 'made-up' }] },
  ])
  expect(host.querySelector('form')).toBeNull()
})

test('clicking a server opens its form, which says that a secret is saved and sends back its name alone', async () => {
  const saved: unknown[] = []
  agentSettingsDouble.mcpServersSave = async (input) => {
    saved.push(input)
    return { ok: true, id: 'playwright' }
  }
  const appSettings = useWorkspaceStore.getState().appSettings
  const playwright = {
    ...server('playwright', 'Playwright'),
    args: ['two words'],
    env: { DEBUG: 'on' },
    envVarNames: ['FROM_HERE'],
    savedEnvNames: ['KEY', 'OLD'],
  }
  useWorkspaceStore.setState({
    appSettings: { ...appSettings, mcp: { syncEnabled: true, servers: { playwright } } },
  })
  await render()
  await act(async () => button('Show details for Playwright').click())
  expect(box('Arguments').value).toBe('"two words"')
  expect(box('Value of KEY').value).toBe('')
  expect(box('Value of KEY').placeholder).toBe('Saved. Type to replace it.')
  await act(async () => button('Remove OLD').click())
  await act(async () => button('Save').click())
  await settle()
  expect(saved).toEqual([
    {
      id: 'playwright',
      name: 'Playwright',
      command: 'npx',
      argsLine: '"two words"',
      env: [{ name: 'KEY', secret: true }, { name: 'DEBUG', value: 'on' }, { name: 'FROM_HERE' }],
      headers: [],
    },
  ])
})

test('a web address takes headers and the variable that holds its token, in place of arguments', async () => {
  const saved: unknown[] = []
  agentSettingsDouble.mcpServersSave = async (input) => {
    saved.push(input)
    return { ok: true, id: 'web' }
  }
  await render()
  await act(async () => button('Add a server').click())
  await type('Command or web address', 'https://example.com/mcp')
  expect(host.textContent).not.toContain('Arguments')
  await type('Name', 'Web')
  await type('Variable that holds the access token', 'TOKEN')
  await act(async () => button('Add server').click())
  await settle()
  expect(saved).toEqual([{ name: 'Web', url: 'https://example.com/mcp', env: [{ name: 'TOKEN' }], headers: [] }])
})

test('a server with a secret says which terminals here start it without the secret', async () => {
  const cli = (id: string, displayName: string, terminalMcpSecrets: 'reference' | 'named-variables' | 'none') =>
    ({ id, displayName, terminalMcpSecrets }) as never
  const appSettings = useWorkspaceStore.getState().appSettings
  const open = async (over: object, clients = ['alpha', 'beta', 'gamma']) => {
    const servers = { notes: { ...server('notes', 'Notes'), clients, ...over } }
    useWorkspaceStore.setState({
      pluginCatalogEntries: [
        cli('alpha', 'Alpha', 'reference'),
        cli('beta', 'Beta', 'named-variables'),
        cli('gamma', 'Gamma', 'none'),
      ],
      appSettings: { ...appSettings, mcp: { syncEnabled: true, servers } },
    })
    await render()
    await act(async () => button('Show details for Notes').click())
    await settle()
    const said = /Chats get the secret values[^.]*\./u.exec(host.textContent ?? '')?.[0]
    await act(async () => button('Cancel').click())
    return said
  }
  const start = 'Chats get the secret values, but'
  expect(await open({ env: { KEY: 'plain' } })).toBeUndefined()
  expect(await open({ savedEnvNames: ['KEY'] }, ['alpha'])).toBeUndefined()
  expect(await open({ savedEnvNames: ['KEY'] })).toBe(
    `${start} Gamma terminals and Beta terminals that start with connectors start this server without them.`,
  )
  // Every terminal of a CLI that reads the variable itself goes without.
  expect(await open({ savedEnvNames: ['OPENAI_API_KEY'] }, ['beta'])).toBe(
    `${start} Beta terminals start this server without them.`,
  )
  machines = ['local', 'wsl:Ubuntu']
  expect(await open({ savedEnvNames: ['KEY'] }, ['alpha'])).toBe(
    `${start} terminals in WSL start this server without them.`,
  )
})

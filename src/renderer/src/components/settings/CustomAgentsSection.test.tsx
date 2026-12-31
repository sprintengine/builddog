// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type {
  CustomAgentInput,
  CustomAgentListing,
  CustomAgentSaveResult,
  RegistryAgent,
} from '../../../../../packages/studio-protocol/src/public'
import type { ManagedPolicy } from '../../../../shared/policy/policy-schema'
import { agentSettingsDouble, resetAgentSettingsDouble } from '../../studio/agentSettings.double'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmActionHost } from '../actions/confirmAction'
import { ConfirmDialogProvider } from '../ui'

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

const { CustomAgentsSection, useCustomAgentInstall } = await import('./CustomAgentsSection')

/** The section as the Settings panel has it: `shown` is whether its tab is the open one. */
function Panel({ shown }: { shown: boolean }): React.JSX.Element | null {
  const run = useCustomAgentInstall()
  return shown ? <CustomAgentsSection run={run} /> : null
}

const tiny: CustomAgentListing = {
  id: 'acp-tiny',
  name: 'Tiny',
  command: '/opt/tiny',
  args: ['acp', 'two words'],
  envNames: ['TOKEN'],
  source: { kind: 'local' },
  version: '1.2.3',
  runningChats: 2,
}

let root: Root
let host: HTMLDivElement
let saved: CustomAgentInput[]
let removed: string[]
const refreshed = vi.fn(async () => undefined)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetAgentSettingsDouble()
  managed.policy = null
  saved = []
  removed = []
  refreshed.mockClear()
  agentSettingsDouble.customAgentsList = async () => [tiny]
  agentSettingsDouble.customAgentsSave = async (input) => {
    saved.push(input)
    return { ok: true, agent: { ...tiny, name: input.name } }
  }
  agentSettingsDouble.customAgentsRemove = async (id) => void removed.push(id)
  useWorkspaceStore.setState({ refreshPluginCatalog: refreshed, refreshCliAvailability: refreshed } as never)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))

async function render(shown = true): Promise<void> {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <Panel shown={shown} />
        <ConfirmActionHost />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
}

const button = (name: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>('button')].filter(
    (each) => (each.getAttribute('aria-label') ?? each.textContent) === name,
  )
  expect(found.length, name).toBeGreaterThan(0)
  return found.at(-1)!
}
const press = async (name: string): Promise<void> => {
  await act(async () => button(name).click())
  await settle()
}
const field = (label: string): HTMLInputElement => {
  const of = [...document.querySelectorAll('label')].find((each) => each.textContent === label)?.htmlFor
  const found = of ? document.getElementById(of) : document.querySelector(`[aria-label="${label}"]`)
  expect(found, label).not.toBeNull()
  return found as HTMLInputElement
}
const type = (label: string, value: string): void => {
  const element = field(label)
  const kind = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
  act(() => {
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('a Studio that is too old to have any draws nothing', async () => {
  agentSettingsDouble.customAgentsList = async () => null
  await render()
  expect(host.textContent).toBe('')
})

test('an agent is added with one argument to a line, and New chat hears of it', async () => {
  agentSettingsDouble.customAgentsList = async () => []
  await render()
  expect(host.textContent).toContain('Agent Client Protocol')
  await press('Add an agent')
  type('Name', 'My tool')
  type('Command', 'my-tool')
  type('Arguments', 'acp\n\n--label=two words\n')
  await press('Add a variable')
  type('Variable name', 'TOKEN')
  expect(field('Value of TOKEN').type).toBe('password')
  type('Value of TOKEN', 's3cret')
  await press('Add an agent')
  expect(saved).toEqual([
    {
      name: 'My tool',
      command: 'my-tool',
      args: ['acp', '--label=two words'],
      env: [{ name: 'TOKEN', value: 's3cret' }],
    },
  ])
  expect(refreshed).toHaveBeenCalledTimes(2)
  expect(document.querySelector('form')).toBeNull()
})

test('clicking an agent opens its form, and a value that is not typed again is kept without being shown', async () => {
  await render()
  await act(async () => (host.querySelector('li .group') as HTMLElement).click())
  expect(field('Arguments').value).toBe('acp\ntwo words')
  expect(field('Value of TOKEN').value).toBe('')
  type('Name', 'Tiny two')
  await press('Save')
  expect(saved).toEqual([
    { id: 'acp-tiny', name: 'Tiny two', command: '/opt/tiny', args: ['acp', 'two words'], env: [{ name: 'TOKEN' }] },
  ])
})

test('a program that did not answer keeps the form open, with what it printed', async () => {
  agentSettingsDouble.customAgentsSave = async () => ({
    ok: false,
    message: 'It stopped before it answered.',
    output: 'config: no provider',
  })
  await render()
  await press('Add an agent')
  type('Name', 'X')
  type('Command', 'x')
  await press('Add an agent')
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('It stopped before it answered.')
  expect(document.querySelector('pre')?.textContent).toBe('config: no provider')
  expect(field('Command').value).toBe('x')
})

test('an agent that nobody is signed in to is added, and its own words say how to sign in', async () => {
  agentSettingsDouble.customAgentsSave = async () => ({
    ok: true,
    agent: tiny,
    signedIn: false,
    signInHint: 'Put your key in ~/.tiny/key.',
  })
  await render()
  await press('Add an agent')
  type('Name', 'Tiny')
  type('Command', 'tiny')
  await press('Add an agent')
  expect(host.textContent).toContain('Put your key in ~/.tiny/key.')
})

test('removing one asks first, and says how many chats will stop', async () => {
  await render()
  await act(async () => (host.querySelector('li .group') as HTMLElement).click())
  await press('Remove')
  expect(removed).toEqual([])
  expect(document.body.textContent).toContain('2 chats are running on it and will stop.')
  await press('Remove')
  expect(removed).toEqual(['acp-tiny'])
})

test('under a policy that refuses such agents, nothing can be added, and one that is there can still be removed', async () => {
  managed.policy = { limits: { agents: { allowCustom: false } } } satisfies Partial<ManagedPolicy>
  await render()
  expect(host.textContent).toContain('Acme doesn’t allow agents that you add yourself.')
  expect(host.textContent).not.toContain('Add an agent')
  expect(host.textContent).toContain('Tiny')
  agentSettingsDouble.customAgentsList = async () => []
  act(() => root.unmount())
  root = createRoot(host)
  await render()
  expect(host.textContent).toBe('')
})

test('where the policy lets BuildDog install nothing, Add an agent says so and opens on a command', async () => {
  managed.policy = { limits: { installs: { enabled: false } } } satisfies Partial<ManagedPolicy>
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: null })
  await render()
  await press('Add an agent')
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'Acme doesn’t let BuildDog install or update programs on this machine.',
  )
})

const goose: RegistryAgent = {
  id: 'goose',
  name: 'goose',
  description: 'An open agent.',
  version: '1.64.0',
  publisher: 'Block',
  installs: true,
}
const byHand: RegistryAgent = {
  id: 'devin',
  name: 'Devin',
  description: 'Another agent.',
  version: '1.0.0',
  publisher: 'Cognition',
  page: 'https://devin.example.com/',
  installs: false,
}
const row = (name: string): HTMLButtonElement =>
  [...document.body.querySelectorAll('button')].find((each) => each.textContent?.includes(name))!
const click = async (element: HTMLElement): Promise<void> => {
  await act(async () => element.click())
  await settle()
}

test('an agent of the registry is searched for, asks once whose code it is, and is installed', async () => {
  const installs: string[][] = []
  let finish = (_: CustomAgentSaveResult): void => undefined
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: [byHand, goose] })
  agentSettingsDouble.customAgentsInstall = (id, version) => {
    installs.push([id, version])
    return new Promise((resolve) => (finish = resolve))
  }
  await render()
  await press('Add an agent')
  type('Search for an agent', 'block')
  expect(row('Devin')).toBeUndefined()
  await click(row('goose'))
  expect(document.body.textContent).toContain(
    'This runs code from Block on this computer, with access to your files and the network.',
  )
  expect(installs).toEqual([])
  await press('Install')
  expect(installs).toEqual([['goose', '1.64.0']])
  expect(document.body.querySelector('[aria-label="Installing goose…"]')).not.toBeNull()
  await click(row('goose'))
  expect(installs).toHaveLength(1)
  expect(document.body.textContent).not.toContain('This runs code from')
  expect(row('Add an agent by its command').disabled).toBe(true)
  await act(async () => finish({ ok: false, message: 'The download stopped.', output: 'last words' }))
  await settle()
  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('The download stopped.')
  expect(document.body.querySelector('pre')?.textContent).toBe('last words')
  await click(row('goose'))
  await press('Install')
  await act(async () => finish({ ok: true, agent: { ...tiny, id: 'acp-goose', name: 'goose' } }))
  await settle()
  expect(document.body.querySelector('[type="search"]')).toBeNull()
  expect(refreshed).toHaveBeenCalledTimes(2)
})

test('an agent that cannot be checked opens its own page, and the last row takes a command', async () => {
  const opened: string[] = []
  vi.stubGlobal('api', { openExternal: async (url: string) => (opened.push(url), { ok: true }) })
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: [byHand] })
  await render()
  await press('Add an agent')
  expect(row('Devin').textContent).toContain('Another agent. Install it yourself, then add its command.')
  await click(row('Devin'))
  expect(opened).toEqual(['https://devin.example.com/'])
  await press('Add an agent by its command')
  expect(field('Command').value).toBe('')
  vi.unstubAllGlobals()
})

test('a list that cannot be read says so, and a command can still be added', async () => {
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: null, message: 'No connection.' })
  await render()
  await press('Add an agent')
  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('No connection.')
  await press('Add an agent by its command')
  expect(field('Command').value).toBe('')
})

test('an installed agent of the registry is updated when the person says so, and its form has no command', async () => {
  const installs: string[][] = []
  const installed: CustomAgentListing = {
    ...tiny,
    source: { kind: 'registry', agentId: 'goose', version: '1.63.0' },
    update: '1.64.0',
  }
  agentSettingsDouble.customAgentsList = async () => [installed]
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: [goose] })
  agentSettingsDouble.customAgentsInstall = async (id, version) => {
    installs.push([id, version])
    return { ok: true, agent: installed }
  }
  await render()
  expect(host.textContent).toContain('Update available · 1.64.0')
  await press('Update now')
  expect(installs).toEqual([['goose', '1.64.0']])
  await click(document.body.querySelector('li .group') as HTMLElement)
  expect([...document.body.querySelectorAll('label')].map((each) => each.textContent)).not.toContain('Command')
  type('Name', 'Mine')
  await press('Save')
  expect(saved[0]?.name).toBe('Mine')
  await press('Add an agent')
  expect(document.body.textContent).toContain('No agents match')
})

test('an install that is under way is still there after another tab, and says how it ended', async () => {
  const installs: string[] = []
  let finish = (_: CustomAgentSaveResult): void => undefined
  agentSettingsDouble.customAgentsRegistry = async () => ({ agents: [byHand, goose] })
  agentSettingsDouble.customAgentsInstall = (id) => {
    installs.push(id)
    return new Promise((resolve) => (finish = resolve))
  }
  await render()
  await press('Add an agent')
  await click(row('goose'))
  await press('Install')
  // The dialog can be closed while it goes on: the section says so.
  await press('Close')
  expect(host.textContent).toContain('Installing goose…')
  await press('Add an agent')
  await render(false)
  expect(host.textContent).toBe('')
  await render()
  expect(document.body.querySelector('[aria-label="Installing goose…"]')).not.toBeNull()
  await click(row('goose'))
  expect(document.body.textContent).not.toContain('This runs code from')
  expect(installs).toEqual(['goose'])

  // It fails while the section is away.
  await render(false)
  await act(async () => finish({ ok: false, message: 'The download stopped.' }))
  await render()
  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain('The download stopped.')

  // It succeeds after the person has come back, and the agent is in the list at once.
  await click(row('goose'))
  await press('Install')
  await render(false)
  await render()
  const added: CustomAgentListing = {
    ...tiny,
    id: 'acp-goose',
    name: 'goose',
    source: { kind: 'registry', agentId: 'goose', version: '1.64.0' },
  }
  agentSettingsDouble.customAgentsList = async () => [tiny, added]
  await act(async () => finish({ ok: true, agent: added, signedIn: false, signInHint: 'Run goose configure.' }))
  await settle()
  expect(document.body.querySelector('[type="search"]')).toBeNull()
  expect(host.textContent).toContain('From the public list of agents')
  expect(host.textContent).toContain('Run goose configure.')
})

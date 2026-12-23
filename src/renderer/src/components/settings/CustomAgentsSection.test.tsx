// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { CustomAgentInput, CustomAgentListing } from '../../../../../packages/studio-protocol/src/public'
import type { ManagedPolicy } from '../../../../shared/policy/policy-schema'
import { agentSettingsDouble, resetAgentSettingsDouble } from '../../studio/agentSettings.double'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmDialogProvider } from '../ui'

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

const { CustomAgentsSection } = await import('./CustomAgentsSection')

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

async function render(): Promise<void> {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <CustomAgentsSection />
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
  expect(host.querySelector('form')).toBeNull()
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
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('It stopped before it answered.')
  expect(host.querySelector('pre')?.textContent).toBe('config: no provider')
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

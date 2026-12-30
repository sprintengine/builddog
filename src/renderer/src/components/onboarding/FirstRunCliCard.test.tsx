// @vitest-environment jsdom
//
// The card for a computer with no agent on it: it recommends one, folds the
// rest, and stays until the person has seen that the install worked.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../store/workspaceStore'
import type { CliInstallRun } from '../settings/cliInstalls'

const runs = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../settings/cliInstalls', async (original) => ({
  ...(await original<typeof import('../settings/cliInstalls')>()),
  useCliInstalls: () => ({ get: (cli: string) => runs.get(cli), install: vi.fn(), cancel: vi.fn(), methods: vi.fn() }),
}))
vi.mock('../settings/agentSignIns', () => ({ PasteCode: () => null, useAgentSignIns: () => ({ flows: {} }) }))

const policy = vi.hoisted(() => ({ allow: null as string[] | null }))
vi.mock('../../studio/managedPolicy', async (original) => ({
  ...(await original<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () =>
    policy.allow && {
      policy: { version: 1, organization: 'Acme', limits: { agents: { allow: policy.allow } } },
      organization: 'Acme',
      supportUrl: null,
    },
}))

const { default: FirstRunCliCard } = await import('./FirstRunCliCard')

const entry = (id: string, displayName: string) => ({ id, displayName, binary: id, installed: true })

let root: Root
let host: HTMLDivElement
const onHold = vi.fn()
const onDismiss = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  runs.clear()
  policy.allow = null
  useWorkspaceStore.setState({
    pluginCatalogEntries: [
      entry('antigravity', 'Antigravity'),
      entry('claude-code', 'Claude Code'),
      entry('codex', 'Codex'),
      entry('generic-shell', 'Generic Shell'),
    ],
    cliAvailabilityStatus: 'ready',
    cliAvailability: Object.fromEntries(
      ['antigravity', 'claude-code', 'codex'].map((id) => [id, { installed: false }]),
    ),
  } as never)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const draw = () => act(async () => root.render(<FirstRunCliCard onHold={onHold} onDismiss={onDismiss} />))
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)

test('it leads with the common agents, folds the rest, and lists no shell', async () => {
  await draw()
  expect(button('Install Claude Code')).toBeTruthy()
  expect(button('Install Codex')).toBeTruthy()
  expect(button('Install Antigravity')).toBeFalsy()
  expect(host.textContent).not.toContain('Generic Shell')
  await act(async () => button('Show one more agent')!.click())
  expect(button('Install Antigravity')).toBeTruthy()
})

test('an install holds the card, and its end is the way on to a chat', async () => {
  runs.set('claude-code', {
    status: 'installing',
    installer: null,
    log: '',
    startedAt: Date.now(),
    lastOutputAt: Date.now(),
  } as unknown as CliInstallRun)
  await draw()
  expect(onHold).toHaveBeenCalled()
  expect(button('Start a chat')).toBeFalsy()
  runs.set('claude-code', { status: 'installed', version: '2.1.0', finishedAt: Date.now() })
  await draw()
  await act(async () => button('Start a chat')!.click())
  expect(onDismiss).toHaveBeenCalled()
})

test('it offers no agent that the policy refuses', async () => {
  policy.allow = ['codex']
  await draw()
  expect(button('Install Codex')).toBeTruthy()
  expect(button('Install Claude Code')).toBeFalsy()
  expect(button('Show one more agent')).toBeFalsy()
})

// @vitest-environment jsdom
//
// First-run setup's sign-in step: one row for each installed agent that is
// not signed in, in the setup that is chosen, and no step at all when every
// agent is signed in. An agent whose sign-in cannot be read is listed only
// with BuildDog's own setup, and only when BuildDog gives it a folder. One
// that setup is installing is counted, so that the step is not passed over
// while the install runs.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SetupFrameContext } from '../setupStep'

const fixtures = vi.hoisted(() => ({
  setup: 'builddog' as 'builddog' | 'global',
  signedIn: {} as Record<string, boolean | null>,
  readFails: false,
}))

const forge = vi.hoisted(() => ({
  startAgentSignIn: vi.fn(),
  waitForForgeSignIn: vi.fn(),
  cancelForgeSignIn: vi.fn(async () => undefined),
  pasteSignInCode: vi.fn(async () => true),
}))
vi.mock('../../../studio/forgeSetup', () => forge)

vi.mock('../../../studio/agentSetupImport', () => ({
  readWindowAgentSetup: async () => fixtures.setup,
  readWindowAgentSignIns: async () => {
    if (fixtures.readFails) throw new Error('The server is restarting.')
    return fixtures.signedIn
  },
}))

const installs = vi.hoisted(() => ({ status: {} as Record<string, { status: string; [key: string]: unknown }> }))
vi.mock('../setupAgents', async (original) => ({
  ...(await original<typeof import('../setupAgents')>()),
  setupAgentInstall: (cli: string) => installs.status[cli],
  useSetupAgentInstalls: () => (cli: string) => installs.status[cli],
}))

const managed = vi.hoisted(() => ({ allow: null as string[] | null }))
vi.mock('../../../studio/managedPolicy', async (original) => {
  const answer = () =>
    managed.allow && {
      policy: { version: 1, organization: 'Acme', limits: { agents: { allow: managed.allow } } },
      organization: 'Acme',
      supportUrl: null,
    }
  return {
    ...(await original<typeof import('../../../studio/managedPolicy')>()),
    useManagedPolicy: answer,
    windowManagedPolicy: answer,
  }
})

const { step, needsSignIn } = await import('./signIn')
const { step: agentsStep } = await import('./agents')

function entry(id: string, displayName: string): PluginCatalogEntry {
  return {
    id,
    displayName,
    source: 'bundled',
    version: 1,
    binary: id,
    resumeSession: false,
    sessionIdFromCaller: false,
    agentStateCapable: true,
  }
}

const installed = (id: string) => ({ cli: id, installed: true, resolvedPath: `/usr/local/bin/${id}`, version: '1.0.0' })

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.setup = 'builddog'
  fixtures.readFails = false
  managed.allow = null
  fixtures.signedIn = { 'claude-code': true, codex: true }
  installs.status = {}
  // Claude Code and Codex are on this computer, and Cursor is not.
  useWorkspaceStore.setState({
    pluginCatalogEntries: [entry('claude-code', 'Claude Code'), entry('codex', 'Codex'), entry('cursor', 'Cursor')],
    cliAvailability: {
      'claude-code': installed('claude-code'),
      codex: installed('codex'),
      cursor: { cli: 'cursor', installed: false, resolvedPath: null, version: null },
    } as unknown as AgentCliAvailabilityMap,
    cliAvailabilityStatus: 'ready',
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

test('the step is passed over when every installed agent is signed in', async () => {
  expect(await step.shows!()).toBe(false)
})

test('with BuildDog’s own setup, an agent whose sign-in cannot be read is to be signed in', async () => {
  fixtures.signedIn = { 'claude-code': null, codex: true }
  expect(await step.shows!()).toBe(true)
})

test('with the existing setup, only an agent known not to be signed in is listed', async () => {
  fixtures.setup = 'global'
  fixtures.signedIn = { 'claude-code': null, codex: true }
  expect(await step.shows!()).toBe(false)
  fixtures.signedIn = { 'claude-code': null, codex: false }
  expect(await step.shows!()).toBe(true)
})

test('an agent whose sign-in cannot be read is listed only when BuildDog’s own setup gives it a folder', () => {
  const own = { setup: 'builddog' as const, signedIn: {} }
  expect(needsSignIn('claude-code', 'found', own)).toBe(true)
  expect(needsSignIn('muse', 'found', own)).toBe(false)
  expect(needsSignIn('muse', 'setup', own)).toBe(true)
  expect(needsSignIn('claude-code', 'found', { ...own, setup: 'global' })).toBe(false)
})

test('an agent that setup is still installing keeps the step', async () => {
  installs.status = { cursor: { status: 'installing' } }
  expect(await step.shows!()).toBe(true)
})

const frame = {
  openSubStep: () => undefined,
  subStepDone: () => false,
  setContinueHandler: () => undefined,
  setSkipHandler: () => undefined,
  readState: () => ({ found: false, value: undefined }),
  writeState: () => undefined,
}

async function show(shown = step) {
  const Body = shown.Body!
  await act(async () =>
    root.render(
      <SetupFrameContext.Provider value={frame}>
        <Body />
      </SetupFrameContext.Provider>,
    ),
  )
}

const button = (name: string) =>
  [...host.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!

test('a row for each installed agent that is not signed in, each with Sign in', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: false, cursor: false }
  await show()
  expect(host.textContent).toContain('Codex')
  expect(host.textContent).not.toContain('Claude Code')
  expect(host.textContent).not.toContain('Cursor')
  expect([...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual([
    'Sign in to Codex',
  ])
})

test('sign-ins that could not be read say why, and can be read again', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: false }
  fixtures.readFails = true
  await show()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('The server is restarting.')
  fixtures.readFails = false
  await act(async () => button('Try again').click())
  expect(button('Sign in to Codex')).toBeTruthy()
})

test('an install that fails while the step shows keeps its row, with the reason', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: true }
  const run = { installer: null, log: '', startedAt: Date.now(), lastOutputAt: Date.now() }
  installs.status = { cursor: { ...run, status: 'installing' } }
  await show()
  expect(host.textContent).toContain('Cursor')
  installs.status = { cursor: { ...run, status: 'failed', why: 'no_connection', others: [] } }
  await show()
  expect(host.textContent).toContain('Cursor')
})

test('a sign-in can be cancelled by a person who closed the page', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: false }
  forge.startAgentSignIn.mockResolvedValue({
    ok: true,
    id: 'one',
    url: 'https://example.com',
    code: null,
    paste: false,
  })
  let end = (_: { ok: false; message: string }) => {}
  forge.waitForForgeSignIn.mockReturnValue(new Promise((resolve) => (end = resolve)))
  await show()
  await act(async () => button('Sign in to Codex').click())
  expect(button('Sign in to Codex')).toBeUndefined()
  await act(async () => button('Cancel').click())
  expect(forge.cancelForgeSignIn).toHaveBeenCalledWith('one')
  // The server then says that it ended, which is no failure to the person who ended it.
  await act(async () => end({ ok: false, message: 'Stopped.' }))
  expect(button('Sign in to Codex').textContent).toBe('Sign in')
  expect(host.textContent).not.toContain('Stopped.')
})

test('an agent that the policy refuses is no step to sign in to', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: false }
  managed.allow = ['claude-code']
  expect(await step.shows!()).toBe(false)
})

test('the agents step offers no agent that the policy refuses, and says why one that is here does not run', async () => {
  managed.allow = ['claude-code']
  await show(agentsStep)
  expect(host.textContent).toContain('Acme doesn’t allow this agent on this computer.')
  expect(host.textContent).not.toContain('Cursor')
  expect(host.querySelector('[aria-label*="Codex"]')).toBeNull()
})

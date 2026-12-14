// @vitest-environment jsdom
//
// First-run setup's sign-in step: one row for each installed agent that is
// not signed in, in the setup that is chosen, and no step at all when every
// agent is signed in. With BuildDog's own setup an agent whose sign-in cannot
// be read is listed; with the existing setup only one known not to be signed
// in is.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SetupFrameContext } from '../setupStep'

const fixtures = vi.hoisted(() => ({
  setup: 'builddog' as 'builddog' | 'global',
  signedIn: {} as Record<string, boolean | null>,
}))

vi.mock('../../../studio/agentSetupImport', () => ({
  readWindowAgentSetup: async () => fixtures.setup,
  readWindowAgentSignIns: async () => fixtures.signedIn,
}))

const { step } = await import('./signIn')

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
  fixtures.signedIn = { 'claude-code': true, codex: true }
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

test('a row for each installed agent that is not signed in, each with Sign in', async () => {
  fixtures.signedIn = { 'claude-code': true, codex: false, cursor: false }
  const Body = step.Body!
  const frame = {
    openSubStep: () => undefined,
    subStepDone: () => false,
    setContinueHandler: () => undefined,
    setSkipHandler: () => undefined,
    readState: () => ({ found: false, value: undefined }),
    writeState: () => undefined,
  }
  await act(async () =>
    root.render(
      <SetupFrameContext.Provider value={frame}>
        <Body />
      </SetupFrameContext.Provider>,
    ),
  )
  expect(host.textContent).toContain('Codex')
  expect(host.textContent).not.toContain('Claude Code')
  expect(host.textContent).not.toContain('Cursor')
  expect([...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual([
    'Sign in to Codex',
  ])
})

// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'

// Settings ▸ Agents, sync of the agents' setups: one switch, and one row for
// each agent with how its sync stands. Updates are always taken, so a row has
// nothing to press. A machine where sync is not available shows nothing.

const fixtures = vi.hoisted(() => ({
  state: null as AgentSyncState | null,
  patches: [] as boolean[],
}))

vi.mock('../../studio/agentSync', () => ({
  holdAgentSync: () => ({
    read: async () => fixtures.state,
    follow: () => () => undefined,
    setEnabled: async (enabled: boolean) => {
      fixtures.patches.push(enabled)
      fixtures.state = { ...fixtures.state!, enabled }
      return fixtures.state
    },
    release: () => undefined,
  }),
}))

const { AgentSyncSection } = await import('./AgentSyncSection')

const version = { id: 'b'.repeat(32), checksum: 'a'.repeat(64), lineage: [], aliases: [], at: 1 }
const holds = { instructions: 'CLAUDE.md', skills: 14, plugins: 3, mcpServers: 1 }

function item(overrides: Partial<AgentSyncItemState> = {}): AgentSyncItemState {
  return {
    item: 'setup:claude-code',
    runtime: 'claude-code',
    folder: '~/.builddog/agents/claude',
    version,
    holds,
    peers: [],
    ...overrides,
  }
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.patches = []
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function render(target?: { route: string; name: string }): Promise<void> {
  await act(async () => {
    root.render(target ? <AgentSyncSection target={target} /> : <AgentSyncSection />)
  })
  await act(async () => {
    await Promise.resolve()
  })
}

test('a BuildDog that does not serve sync shows nothing, and nor does one where sync is not available', async () => {
  fixtures.state = null
  await render()
  expect(host.textContent).toBe('')

  fixtures.state = { enabled: false, available: false, items: [item()] }
  await render()
  expect(host.textContent).toBe('')
})

test('off, the switch turns it on, and each row says what the setup holds', async () => {
  fixtures.state = {
    enabled: false,
    available: true,
    items: [item({ version: null }), item({ item: 'setup:codex', runtime: 'codex', version: null, holds: null })],
  }
  await render()
  const switches = host.querySelectorAll('[role="switch"]')
  expect(switches).toHaveLength(1)
  expect(host.textContent).toContain('CLAUDE.md, 14 skills, 3 plugins, 1 MCP server')
  expect(host.textContent).toContain('Nothing set up yet')
  await act(async () => {
    ;(switches[0] as HTMLElement).click()
  })
  expect(fixtures.patches).toEqual([true])
})

test('on, each row says how its sync stands with the paired machines', async () => {
  fixtures.state = {
    enabled: true,
    available: true,
    items: [
      item({
        peers: [
          { machineName: 'build-box', same: true, newer: false },
          { machineName: 'mac-mini', same: true, newer: false },
        ],
      }),
      item({
        item: 'setup:codex',
        runtime: 'codex',
        peers: [{ machineName: 'build-box', same: false, newer: true }],
      }),
      item({ item: 'setup:opencode', runtime: 'opencode' }),
    ],
  }
  await render()
  expect(host.textContent).toContain('In sync with build-box and mac-mini')
  expect(host.textContent).toContain('Updating from build-box')
  expect(host.textContent).toContain('Only on this machine')
  // Nothing to press: updates are always taken.
  expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Sync')).toBe(false)
})

test('on, an agent with nothing set up says so, not that its setup is only here', async () => {
  fixtures.state = {
    enabled: true,
    available: true,
    items: [item({ item: 'setup:codex', runtime: 'codex', version: null, holds: null })],
  }
  await render()
  expect(host.textContent).toContain('Nothing set up yet')
  expect(host.textContent).not.toContain('Only on this machine')
})

test("under a paired machine's row, a setup that only it has is named as that machine's", async () => {
  fixtures.state = { enabled: true, available: true, items: [item()] }
  await render({ route: 'tailnet:conn-1', name: 'desk-b' })
  expect(host.textContent).toContain('Only on desk-b')
  expect(host.textContent).not.toContain('this machine')
})

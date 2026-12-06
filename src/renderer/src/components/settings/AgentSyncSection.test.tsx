// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'

// Settings ▸ Agents, sync of the agents' instructions: off, it is one switch;
// on, each runtime's file is a row, and an update another machine has takes
// the row's line with a Sync that opens the diff window.

const fixtures = vi.hoisted(() => ({
  state: null as AgentSyncState | null,
  patches: [] as unknown[],
  opened: [] as unknown[],
}))

vi.mock('../../studio/agentSync', () => ({
  readAgentSync: async () => fixtures.state,
  followAgentSync: () => () => undefined,
  setAgentSyncSettings: async (patch: Partial<AgentSyncState>) => {
    fixtures.patches.push(patch)
    fixtures.state = { ...fixtures.state!, ...patch } as AgentSyncState
    return fixtures.state
  },
}))
vi.mock('../auxWindows/openAgentSyncDiffWindow', () => ({
  openAgentSyncDiffWindow: async (target: unknown) => {
    fixtures.opened.push(target)
  },
}))

const { AgentSyncSection } = await import('./AgentSyncSection')

const SUM = 'a'.repeat(64)
const version = { checksum: SUM, parent: null, lineage: [], machine: 'mac-mini', at: 1 }

function item(overrides: Partial<AgentSyncItemState> = {}): AgentSyncItemState {
  return {
    item: 'instructions:claude-code',
    kind: 'instructions',
    runtime: 'claude-code',
    path: '/Users/dev/.claude/CLAUDE.md',
    defaultPath: '/Users/dev/.claude/CLAUDE.md',
    customPath: null,
    exists: true,
    version,
    incoming: [],
    ...overrides,
  }
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.patches = []
  fixtures.opened = []
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function render(): Promise<void> {
  await act(async () => {
    root.render(<AgentSyncSection />)
  })
  await act(async () => {
    await Promise.resolve()
  })
}

test('a BuildDog that does not serve sync shows nothing', async () => {
  fixtures.state = null
  await render()
  expect(host.textContent).toBe('')
})

test('off, it is one switch, and turning it on asks this machine only', async () => {
  fixtures.state = { enabled: false, autoApply: false, items: [] }
  await render()
  const switches = host.querySelectorAll('[role="switch"]')
  expect(switches).toHaveLength(1)
  await act(async () => {
    ;(switches[0] as HTMLElement).click()
  })
  expect(fixtures.patches).toEqual([{ enabled: true }])
})

test('an update shows the file and the machine it is from, and Sync opens the diff window', async () => {
  fixtures.state = {
    enabled: true,
    autoApply: false,
    items: [
      item({
        incoming: [
          {
            connectionId: 'conn-1',
            machineName: 'build-box',
            version: { ...version, checksum: 'b'.repeat(64) },
            conflict: false,
          },
        ],
      }),
      item({
        item: 'instructions:codex',
        runtime: 'codex',
        path: '/Users/dev/.codex/AGENTS.md',
        exists: false,
        version: null,
      }),
    ],
  }
  await render()
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(2)
  expect(host.textContent).toContain('CLAUDE.md from build-box')
  expect(host.textContent).toContain('/Users/dev/.codex/AGENTS.md')
  const sync = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Sync')
  expect(sync).toBeTruthy()
  await act(async () => {
    sync!.click()
  })
  expect(fixtures.opened).toEqual([
    { item: 'instructions:claude-code', connectionId: 'conn-1', checksum: 'b'.repeat(64) },
  ])
})

test('a conflict says both machines changed it', async () => {
  fixtures.state = {
    enabled: true,
    autoApply: false,
    items: [
      item({
        incoming: [{ connectionId: 'conn-1', machineName: 'build-box', version, conflict: true }],
      }),
    ],
  }
  await render()
  expect(host.textContent).toContain('CLAUDE.md changed here and on build-box')
})

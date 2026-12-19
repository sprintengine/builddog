// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { machineIdOf } from '../../../../shared/machine-identity'
import { useWorkspaceStore } from '../../store/workspaceStore'

// Settings ▸ Agents, sync of the agents' setups: one switch, and one row for
// each agent with how its sync stands. Updates are always taken, so a row has
// nothing to press. A machine where sync is not available shows nothing.

const fixtures = vi.hoisted(() => ({
  state: null as AgentSyncState | null,
  patches: [] as boolean[],
  canSettle: true,
  answers: [] as unknown[],
  compared: [] as unknown[],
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
    canSettle: async () => fixtures.canSettle,
    settle: async (answer: unknown) => {
      fixtures.answers.push(answer)
      fixtures.state = { ...fixtures.state!, items: fixtures.state!.items.map((each) => ({ ...each, peers: [] })) }
      return fixtures.state
    },
    release: () => undefined,
  }),
}))

vi.mock('../auxWindows/openSetupCompareWindow', () => ({
  openSetupCompareWindow: (request: unknown) => {
    fixtures.compared.push(request)
  },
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
  fixtures.canSettle = true
  fixtures.answers = []
  fixtures.compared = []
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

test('a setup that waits on the person says so, and its row holds the answers: keep, take and compare', async () => {
  fixtures.state = {
    enabled: true,
    available: true,
    items: [item({ peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'source' }] })],
  }
  await render()
  expect(host.textContent).toContain('Different here and on build-box. Choose which one to keep.')
  // The answers are under the row, so open it.
  await act(async () => {
    ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
  })
  const buttons = () => [...host.querySelectorAll('button')]
  const named = (label: string) => buttons().find((button) => button.textContent === label)!
  expect(named("Keep this machine's")).toBeTruthy()
  await act(async () => {
    named('Compare').click()
  })
  expect(fixtures.compared).toEqual([
    { target: { route: 'local', name: '' }, item: 'setup:claude-code', machineName: 'build-box' },
  ])
  await act(async () => {
    named("Take build-box's").click()
  })
  expect(fixtures.answers).toEqual([{ item: 'setup:claude-code', machineName: 'build-box', keep: 'theirs' }])
  // Once it is settled, the row no longer waits, and its answers go.
  expect(host.textContent).not.toContain('Choose which one to keep')
  expect(buttons().some((button) => button.textContent === 'Compare')).toBe(false)
})

test("a setup that both machines changed says so, and under a paired machine's row the keep answer names it", async () => {
  fixtures.state = {
    enabled: true,
    available: true,
    items: [item({ peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'conflict' }] })],
  }
  await render({ route: 'tailnet:conn-1', name: 'desk-b' })
  expect(host.textContent).toContain('Changed on desk-b and on build-box. Choose which one to keep.')
  await act(async () => {
    ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
  })
  const labels = [...host.querySelectorAll('button')].map((button) => button.textContent)
  expect(labels).toContain("Keep desk-b's")
  expect(labels).toContain("Take build-box's")
})

test('a machine whose BuildDog takes no answer shows the wait in words, with nothing to press', async () => {
  fixtures.canSettle = false
  fixtures.state = {
    enabled: true,
    available: true,
    items: [item({ peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'source' }] })],
  }
  await render()
  await act(async () => {
    ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
  })
  expect(host.textContent).toContain('Choose which one to keep')
  expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Compare')).toBe(false)
})

test('a machine is called by the name that the owner gave it, and the answer still goes by its own name', async () => {
  const id = machineIdOf({ kind: 'paired', name: 'build-box' })!
  const { appSettings } = useWorkspaceStore.getState()
  useWorkspaceStore.setState({ appSettings: { ...appSettings, machineMarks: { [id]: { name: 'Studio' } } } })
  try {
    fixtures.state = {
      enabled: true,
      available: true,
      items: [item({ peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'conflict' }] })],
    }
    await render()
    expect(host.textContent).toContain('Changed here and on Studio. Choose which one to keep.')
    await act(async () => {
      ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
    })
    const take = [...host.querySelectorAll('button')].find((button) => button.textContent === "Take Studio's")!
    await act(async () => {
      take.click()
    })
    expect(fixtures.answers).toEqual([{ item: 'setup:claude-code', machineName: 'build-box', keep: 'theirs' }])
  } finally {
    useWorkspaceStore.setState({ appSettings })
  }
})

test('an answer that failed leaves a problem on the item, and the answers stay so that the person can try again', async () => {
  fixtures.state = {
    enabled: true,
    available: true,
    items: [
      item({
        problem: 'Could not read build-box.',
        peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'source' }],
      }),
    ],
  }
  await render()
  expect(host.textContent).toContain('Could not read build-box.')
  await act(async () => {
    ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
  })
  const labels = [...host.querySelectorAll('button')].map((button) => button.textContent)
  expect(labels).toContain("Take build-box's")
  expect(labels).toContain('Compare')
})

test('a browser tab, which cannot open the diff window, offers the two answers without Compare', async () => {
  const held = (window as { api?: unknown }).api
  ;(window as { api?: unknown }).api = { clientCapabilities: ['terminals', 'previews'] }
  try {
    fixtures.state = {
      enabled: true,
      available: true,
      items: [item({ peers: [{ machineName: 'build-box', same: false, newer: false, waiting: 'source' }] })],
    }
    await render()
    await act(async () => {
      ;(host.querySelector('[aria-expanded]') as HTMLElement).click()
    })
    const labels = [...host.querySelectorAll('button')].map((button) => button.textContent)
    expect(labels).toContain("Keep this machine's")
    expect(labels).toContain("Take build-box's")
    expect(labels).not.toContain('Compare')
  } finally {
    ;(window as { api?: unknown }).api = held
  }
})

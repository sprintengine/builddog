import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { WorkspacePaneTab } from '../../../../../shared/workspace'

// A terminal tab that came back from storage: the panel, which starts a shell
// when none runs, is mounted only once the chat's machine says that the
// tab's shell still runs, or the person asks for a new one.

const machine = vi.hoisted(() => ({
  status: null as null | (() => Promise<{ processAlive: boolean; suspended: boolean }>),
  asked: [] as string[],
  terminals: null as unknown,
}))
machine.terminals = {
  terminalStatus: (sessionId: string) => {
    machine.asked.push(sessionId)
    return machine.status!()
  },
}
vi.mock('../../panels/agentChat/paneChat', async (original) => ({
  ...(await original<object>()),
  usePaneReach: () => ({ machine: null, files: true, terminal: {} }),
  terminalsOfReach: () => machine.terminals,
}))
vi.mock('../../panels/PlainTerminalPanel', () => ({
  default: ({ terminalId }: { terminalId: string }) => React.createElement('div', { 'data-shell': terminalId }),
}))

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  machine.asked.length = 0
})

async function draw(tab: WorkspacePaneTab): Promise<void> {
  const { PaneTerminal } = await import('./PaneTerminal')
  if (!root) {
    host = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(host)
    root = createRoot(host as unknown as Element)
  }
  await act(async () => {
    root!.render(
      React.createElement(
        React.Suspense,
        { fallback: null },
        React.createElement(PaneTerminal, { workspaceId: 'ws', tab, terminalId: tab.terminalId! }),
      ),
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const kept: WorkspacePaneTab = { id: 't', kind: 'terminal', terminalId: 'one', attachOnly: true }
const shellShown = () => Boolean(host.querySelector('[data-shell="one"]'))

test('a kept terminal tab whose shell still runs shows it', async () => {
  machine.status = async () => ({ processAlive: true, suspended: false })
  await draw(kept)
  assert.deepEqual(machine.asked, ['terminal-one'])
  assert.equal(shellShown(), true)
})

test('a kept terminal tab whose shell has ended starts none until the person asks', async () => {
  machine.status = async () => ({ processAlive: false, suspended: false })
  await draw(kept)
  assert.equal(shellShown(), false)
  assert.match(host.textContent ?? '', /This terminal has ended/)
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const patches: unknown[] = []
  useWorkspaceStore.setState({ updatePaneTab: (_id, _tab, patch) => void patches.push(patch) })
  act(() => host.querySelector('button')!.click())
  assert.deepEqual(patches, [{ attachOnly: false }])
  await draw({ id: 't', kind: 'terminal', terminalId: 'one' })
  assert.equal(shellShown(), true)
})

test('a kept terminal tab whose machine does not answer starts none', async () => {
  machine.status = () => Promise.reject(new Error('offline'))
  await draw(kept)
  assert.equal(shellShown(), false)
  assert.match(host.textContent ?? '', /can’t be reached right now/)
})

test('a terminal tab that was just opened starts its shell at once', async () => {
  await draw({ id: 't', kind: 'terminal', terminalId: 'one' })
  assert.equal(shellShown(), true)
  assert.deepEqual(machine.asked, [])
})

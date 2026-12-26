// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'

// A shell that is not running says so under the terminal, and one press starts another.

/** Anything the panel asks of a terminal: every member is there, callable, and disposable. */
vi.mock('../../utils/createStudioTerminal', () => {
  const anything = (known: Record<PropertyKey, unknown>): unknown =>
    new Proxy(() => undefined, {
      get: (_target, name) =>
        name in known
          ? known[name]
          : name === Symbol.toPrimitive
            ? () => 0
            : name === 'then'
              ? undefined
              : anything({}),
      apply: () => anything({}),
    })
  return {
    createStudioTerminal: () =>
      anything({ terminal: anything({ cols: 80, rows: 24 }), linkRoots: { workspaceRoot: null } }),
  }
})
vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))
vi.mock('./agentChat/paneChat', async () => {
  const { terminalsOn } = await import('../../studio/terminals.double')
  const reach = { terminal: { environment: null }, noTerminal: null, machine: null }
  const terminals = terminalsOn(null as never)
  return {
    usePaneReach: () => reach,
    terminalsOfReach: () => terminals,
  }
})
vi.mock('./agentChat/paneFolder', () => {
  const there = { folderPath: null, unreadable: false }
  return { shellWaitsForFolder: () => false, useChatFolderThere: () => there, usePaneFolder: () => null }
})
// The overlays make their link handlers from the store; this test follows no link.
vi.mock('../terminal/useTerminalPaneOverlays', () => {
  const overlays = { linkHandlers: () => ({}), dropHandlers: {}, overlays: null }
  return {
    inspectLinkedPath: async () => ({ exists: false, isDirectory: false }),
    useTerminalPaneOverlays: () => overlays,
  }
})

const { terminalsDouble } = await import('../../studio/terminals.double')
const { default: PlainTerminalPanel } = await import('./PlainTerminalPanel')
const words = copy.panels.plainTerminalPanel
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
})
Object.assign(window, { api: { platform: 'linux', pathExists: async () => true } })

let root: Root | null = null
const open = async () => {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  root = createRoot(host)
  await act(async () =>
    root?.render(<PlainTerminalPanel workspaceId="w1" terminalId="t1" cwdOverride="/Users/dev/app" />),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const press = async (label: string) => {
    const found = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes(label))
    assert.ok(found, `no button "${label}"`)
    await act(async () => found.click())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  return { host, press }
}
afterEach(async () => {
  await act(async () => root?.unmount())
})

test('a shell that could not start says why, and Try again starts one', async () => {
  let starts = 0
  terminalsDouble.openTerminal = async (sessionId) => {
    starts += 1
    return starts === 1
      ? { ok: false, sessionId, message: 'The folder is gone.', exitCode: 1 }
      : { ok: true, sessionId }
  }
  const pane = await open()
  assert.match(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
  assert.match(pane.host.textContent ?? '', /The folder is gone\./u)
  await pane.press('Try again')
  assert.equal(starts, 2)
  assert.doesNotMatch(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
})

test('a shell that ended offers a new one', async () => {
  let starts = 0
  let end: (code: number) => void = () => {}
  const asked: string[] = []
  terminalsDouble.closeTerminal = async () => void asked.push('close')
  terminalsDouble.openTerminal = async (sessionId) => {
    starts += 1
    asked.push('open')
    return { ok: true, sessionId }
  }
  terminalsDouble.onTerminalExit = (_sessionId, listener) => {
    end = listener
    return () => undefined
  }
  const pane = await open()
  assert.doesNotMatch(pane.host.textContent ?? '', new RegExp(words.ended, 'u'))
  await act(async () => end(0))
  await pane.press(words.startAgain)
  assert.equal(starts, 2)
  // Opened without a close, the shell that ended would only show again.
  assert.deepEqual(asked, ['open', 'close', 'open'])
  assert.doesNotMatch(pane.host.textContent ?? '', new RegExp(words.ended, 'u'))
})

test('a shell that did start, though its answer was lost, loses the notice once it is heard', async () => {
  let alive = false
  let print: (data: string) => void = () => {}
  terminalsDouble.openTerminal = async (sessionId) => ({ ok: false, sessionId, message: 'Lost.', exitCode: 1 })
  terminalsDouble.terminalStatus = async () => ({ processAlive: alive, suspended: false })
  terminalsDouble.onTerminalData = (_sessionId, listener) => {
    print = listener
    return () => undefined
  }
  const pane = await open()
  // The last words of one that never started are no sign of life.
  await act(async () => print('gone'))
  assert.match(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
  alive = true
  await act(async () => print('$ '))
  assert.doesNotMatch(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
})

test('a terminal that is built again drops the notice about the one before', async () => {
  let starts = 0
  terminalsDouble.terminalStatus = async () => ({ processAlive: false, suspended: false })
  terminalsDouble.openTerminal = async (sessionId) => {
    starts += 1
    return starts === 1 ? { ok: false, sessionId, message: 'Gone.', exitCode: 1 } : { ok: true, sessionId }
  }
  const pane = await open()
  assert.match(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
  await act(async () =>
    root?.render(<PlainTerminalPanel workspaceId="w1" terminalId="t1" cwdOverride="/Users/dev/other" />),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  assert.equal(starts, 2)
  assert.doesNotMatch(pane.host.textContent ?? '', new RegExp(words.couldNotStart, 'u'))
})

// @vitest-environment jsdom
//
// When the machine's processes are read. Each read has the machine list every
// process and port, so it is made only while something shows the answer.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const studio = vi.hoisted(() => ({ asked: [] as string[], reconnected: () => {} }))
vi.mock('../../../studio/windowStudioClient', () => {
  const client = {
    supports: () => true,
    request: async (method: string) => {
      studio.asked.push(method)
      return method === 'processes.list' ? { processes: [], scannedAt: 0 } : { tabs: [] }
    },
  }
  return {
    windowStudioClient: async () => client,
    watchWindowStudio: (_api: unknown, listener: () => void) => {
      studio.reconnected = listener
      return () => {}
    },
  }
})

import { OPEN_POLL_MS, ROW_POLL_MS, useProcesses } from './useProcesses'

let root: Root
let offered = false
function Probe(props: { menuOpen: boolean; listShown: boolean }) {
  offered = useProcesses(props).view.offered
  return null
}
const show = (menuOpen: boolean, listShown = false) =>
  act(async () => root.render(<Probe menuOpen={menuOpen} listShown={listShown} />))
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** How many times the processes were read since the last time this was called. */
const reads = () => studio.asked.splice(0).filter((method) => method === 'processes.list').length

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, { api: { studioWindowTicket: async () => ({}) } })
  studio.asked = []
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
})

test('with the menu closed the processes are read once, for the row to be there, and not again', async () => {
  await show(false)
  expect(offered).toBe(true)
  expect(reads()).toBe(1)
  await pass(60 * 60_000)
  expect(reads()).toBe(0)
  // A server that came back may be another one, so it is asked.
  await act(async () => studio.reconnected())
  expect(reads()).toBe(1)
})

test('opening the menu reads them at once, then now and then, and its list every few seconds', async () => {
  await show(false)
  reads()
  await show(true)
  expect(reads()).toBe(1)
  await pass(ROW_POLL_MS)
  expect(reads()).toBe(1)
  await show(true, true)
  expect(reads()).toBe(1)
  await pass(OPEN_POLL_MS * 3)
  expect(reads()).toBe(3)
  await show(false)
  await pass(ROW_POLL_MS * 2)
  expect(reads()).toBe(0)
})

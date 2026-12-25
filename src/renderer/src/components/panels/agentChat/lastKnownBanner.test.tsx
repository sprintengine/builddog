// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { EnvironmentEntry } from '../../../../../shared/environments'
import { resetEnvironmentsForTests } from '../../../hooks/useEnvironments'
import { formatClockTime } from './liveElapsed'
import { LastKnownBanner } from './lastKnownBanner'

// What a chat drawn from its last-known conversation says of its machine:
// how it stands, as the environment list says, when the conversation shown
// was saved, and a Reconnect where trying it again could help.

const ROUTE = 'ssh:m_box'
let state: EnvironmentEntry['connection']['state'] = 'offline'
let refusal: string | null = null
const environmentsRetry = vi.fn(async () => undefined)
let root: Root | null = null
let host: HTMLElement | null = null

const entries = (): EnvironmentEntry[] =>
  [
    {
      environmentId: 'env-box',
      displayName: 'build-box',
      routes: [{ kind: 'ssh', machine: 'm_box' }],
      machine: {},
      descriptor: null,
      connection: { state, detail: refusal, lastReachedAt: null, ...(refusal ? { notAllowed: true } : {}) },
      compatibility: {},
    },
  ] as unknown as EnvironmentEntry[]

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetEnvironmentsForTests()
  refusal = null
  environmentsRetry.mockClear()
  Object.assign(window, {
    api: { environmentsList: async () => entries(), onEnvironmentsChanged: () => () => undefined, environmentsRetry },
  })
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function draw(savedAt: number) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () =>
    root!.render(<LastKnownBanner environment={{ route: ROUTE, label: 'build-box' }} savedAt={savedAt} />),
  )
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  return host
}

test('a machine not answering is said to be not connected, with a Reconnect that asks it again', async () => {
  const savedAt = Date.now() - 60_000
  const shown = await draw(savedAt)
  expect(shown.textContent).toContain(
    `build-box isn’t connected. Showing the conversation as of ${formatClockTime(savedAt)}.`,
  )
  const reconnect = Array.from(shown.querySelectorAll('button')).find((button) => button.textContent === 'Reconnect')
  await act(async () => reconnect!.click())
  expect(environmentsRetry).toHaveBeenCalledExactlyOnceWith(ROUTE)
})

test('a machine being connected to says so, and offers nothing to press', async () => {
  state = 'connecting'
  try {
    const shown = await draw(Date.now())
    expect(shown.textContent).toContain('Connecting to build-box. Showing the conversation as of')
    expect(shown.querySelector('button')).toBeNull()
  } finally {
    state = 'offline'
  }
})

test('a machine that turned this computer away says so', async () => {
  state = 'signed-out'
  try {
    expect((await draw(Date.now())).textContent).toContain('build-box didn’t accept this device.')
  } finally {
    state = 'offline'
  }
})

test('a conversation saved yesterday is said so mid-sentence', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(12, 0, 0, 0)
  expect((await draw(yesterday.getTime())).textContent).toContain(
    `as of yesterday ${formatClockTime(yesterday.getTime())}.`,
  )
})

test('a machine that the managed policy forbids says so, with no Reconnect', async () => {
  state = 'offline'
  refusal = 'Acme has turned off remote control on this machine.'
  const shown = await draw(Date.now() - 60_000)
  expect(shown.textContent).toContain(`${refusal} Showing the conversation as of`)
  expect(shown.textContent).not.toContain('Reconnect')
})

// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { formatElapsedMs, LiveElapsed } from '../components/panels/agentChat/liveElapsed'
import { closeEnvironmentStudios, configureEnvironmentStudio, holdEnvironmentStudio } from './environmentStudio'
import { RouteClock, ThisComputersClock } from './serverClock'

// Running times under a chat on a machine whose clock is not this computer's:
// each counts from when the machine said it began, on that machine's clock.

const AHEAD = 5 * 60_000
let root: Root
let host: HTMLElement
const api = {} as never

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  ;(window as { api?: unknown }).api = api
  configureEnvironmentStudio(api, {
    connect: async () =>
      ({
        state: 'open',
        supports: () => false,
        clockOffset: () => AHEAD,
        closed: new Promise(() => undefined),
        close: () => undefined,
      }) as unknown as StudioClient,
  })
  await holdEnvironmentStudio({ route: 'tailnet:c1', name: 'mac-mini' }, { api }).client
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  closeEnvironmentStudios(api)
  delete (window as { api?: unknown }).api
  vi.unstubAllGlobals()
})

const drawn = async (node: ReactNode) => {
  await act(async () => root.render(node))
  return host.textContent
}

test('a turn that began ten seconds ago on a machine five minutes ahead has run ten seconds', async () => {
  const startedAt = Date.now() + AHEAD - 10_000
  expect(
    await drawn(
      <RouteClock route="tailnet:c1">
        <LiveElapsed startedAt={startedAt} />
      </RouteClock>,
    ),
  ).toBe(formatElapsedMs(10_000))
})

test('the clock outlives the connection, and what this computer timed itself is counted on its own', async () => {
  const chat = (
    <RouteClock route="tailnet:c1">
      <LiveElapsed startedAt={Date.now() + AHEAD - 10_000} />{' '}
      <ThisComputersClock>
        <LiveElapsed startedAt={Date.now() - 3_000} />
      </ThisComputersClock>
    </RouteClock>
  )
  expect(await drawn(chat)).toBe('10s 3s')
  closeEnvironmentStudios(api)
  expect(await drawn(<div>{chat}</div>)).toBe('10s 3s')
})

test('a chat on the window’s own machine, and one on a machine whose clock is not known, count on this computer’s', async () => {
  for (const route of [null, 'ssh:build-box'])
    expect(
      await drawn(
        <RouteClock key={route} route={route}>
          <LiveElapsed startedAt={Date.now() - 10_000} />
        </RouteClock>,
      ),
    ).toBe('10s')
})

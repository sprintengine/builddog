import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { createContainerRelay } from './container-relay'

// The desktop's side of carrying a device to a chat's own container, on its
// own: what it does when the server there does not answer.

const ENV = '7d1e2f30-4a5b-4c6d-8e9f-0a1b2c3d4e5f'

test('a container server that answers but never mints the ticket is given up on, in words', async () => {
  const silent = {
    welcome: { environment: { id: ENV } },
    supports: () => true,
    request: () => new Promise(() => undefined),
  } as unknown as StudioClient
  const relay = createContainerRelay({
    containerOf: (id) =>
      id === ENV
        ? { machine: 'chat0123456789ab', environmentId: ENV, workspaceId: 'w', stopped: false, place: null }
        : null,
    start: async () => ({ ok: true }),
    owner: async () => ({ client: silent }),
    openWindowStream: async () => assert.fail('no stream is opened'),
    used: () => undefined,
    ticketTimeoutMs: 20,
  })
  const minted = await relay.ticket(ENV, {
    deviceId: 'phone-1',
    name: 'android-phone',
    owner: false,
    scopes: ['conversation:read'],
  })
  assert.equal(minted.ok, false)
  assert.ok(!minted.ok && minted.code === 'unavailable')
  assert.match(!minted.ok ? minted.message : '', /did not let the device in within thirty seconds/u)
})

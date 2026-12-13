// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { SharedPlaces } from '../../../../packages/studio-protocol/src/public'

// The window's shared list: a first read that failed during a break in the
// connection does not leave the list empty, because the read after the
// connection comes back names the server that answered.

const studio = vi.hoisted(() => ({
  deliver: null as null | ((shared: SharedPlaces, self?: string) => void),
}))
vi.mock('../studio/sharedPlaces', () => ({
  readSharedPlaces: () => Promise.reject(new Error('The connection is down.')),
  followSharedPlaces: (deliver: (shared: SharedPlaces, self?: string) => void) => {
    studio.deliver = deliver
    return () => undefined
  },
}))

const { useSharedPlaces } = await import('./useSharedPlaces')

test('a read after the connection comes back fills the list when the first read failed', async () => {
  let seen: ReturnType<typeof useSharedPlaces> = null
  function Probe() {
    seen = useSharedPlaces()
    return null
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<Probe />))
  expect(seen).toBeNull()
  const shared: SharedPlaces = { lists: [], records: [] }
  // A push before any read names no server, so it waits.
  await act(async () => studio.deliver!(shared))
  expect(seen).toBeNull()
  await act(async () => studio.deliver!(shared, 'env-desk'))
  expect(seen).toEqual({ shared, self: 'env-desk' })
  await act(async () => root.unmount())
})

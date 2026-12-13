import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { createRemovedPlaces } from './removed-places'

// The machines that the person removed on this device: kept across a restart,
// and taken out once this device is paired with one again.

const A = '6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b'
const B = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

test('a removed machine is kept across a restart, and leaves the list once it is paired again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'removed-places-'))
  const removed = createRemovedPlaces({ dataDir: () => dir })
  await removed.remember(A)
  await removed.remember(B)
  await removed.remember('not an id')
  assert.deepEqual([...(await createRemovedPlaces({ dataDir: () => dir }).list())], [A, B])

  await removed.release([A])
  assert.deepEqual([...(await createRemovedPlaces({ dataDir: () => dir }).list())], [B])
  await rm(dir, { recursive: true, force: true })
})

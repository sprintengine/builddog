import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import type { EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { chatViewPlacements } from './chatViewPlacement'

// The follower itself reads the store and the environment list; only the pure
// rule is under test here.
vi.mock('./workspaceStore', () => ({ useWorkspaceStore: {}, workspaceRegistryReady: new Promise(() => {}) }))
vi.mock('./workspaceSyncClient', () => ({ workspaceSyncClient: {} }))
vi.mock('../hooks/useEnvironments', () => ({ currentEnvironments: () => [], watchEnvironments: () => () => {} }))

const DESK_B = 'env-desk-b-00000000000001'
const BUILD_BOX = 'env-build-box-0000000001'
const deskB: EnvironmentRoute = { kind: 'tailnet', connection: 'tnc_desk_b' }
const buildBox: EnvironmentRoute = { kind: 'ssh', machine: 'build-box' }

const waiting = (route: string) => ({ route, environmentId: null })
const placed = (route: string | null, environmentId: string) => ({ route, environmentId })

test("only a waiting view's route is placed, at the id the list names it by", () => {
  assert.deepEqual(
    chatViewPlacements(
      [waiting('tailnet:tnc_desk_b'), placed('ssh:build-box', BUILD_BOX), placed(null, 'env-own-000000000000001')],
      [
        { environmentId: DESK_B, routes: [deskB] },
        { environmentId: BUILD_BOX, routes: [buildBox] },
      ],
    ),
    [{ route: 'tailnet:tnc_desk_b', environmentId: DESK_B }],
  )
})

test('a route several views wait on is placed once', () => {
  assert.deepEqual(
    chatViewPlacements(
      [waiting('tailnet:tnc_desk_b'), waiting('tailnet:tnc_desk_b'), waiting('tailnet:tnc_desk_b')],
      [
        { environmentId: DESK_B, routes: [deskB] },
        { environmentId: DESK_B, routes: [deskB] },
      ],
    ),
    [{ route: 'tailnet:tnc_desk_b', environmentId: DESK_B }],
  )
})

test('an environment that has not said its id places nothing', () => {
  assert.deepEqual(chatViewPlacements([waiting('tailnet:tnc_desk_b')], [{ environmentId: null, routes: [deskB] }]), [])
})

test('with no view waiting, nothing is asked', () => {
  assert.deepEqual(
    chatViewPlacements([placed('tailnet:tnc_desk_b', DESK_B)], [{ environmentId: DESK_B, routes: [deskB] }]),
    [],
  )
  assert.deepEqual(chatViewPlacements([], [{ environmentId: DESK_B, routes: [deskB] }]), [])
})

import assert from 'node:assert/strict'

import { test } from 'vitest'

import { parseStateView } from './branch-pull-request'
import { countCheckRollup, countCheckRollupByState } from './pull-request-check-counts'
import { parseWatchView } from './pull-request-watch-read'

const ROLLUP = [
  { __typename: 'CheckRun', name: 'Build', status: 'COMPLETED', conclusion: 'SUCCESS' },
  { __typename: 'CheckRun', name: 'Build', status: 'COMPLETED', conclusion: 'FAILURE' },
  { __typename: 'CheckRun', name: 'Lint', status: 'IN_PROGRESS', conclusion: '' },
  { __typename: 'CheckRun', name: 'Docs', status: 'COMPLETED', conclusion: 'SKIPPED' },
  { __typename: 'StatusContext', context: 'deploy', state: 'ERROR' },
  { __typename: 'StatusContext', context: 'preview', state: 'PENDING' },
]

test('the rollup gh lists is counted run by run', () => {
  assert.deepEqual(countCheckRollup(ROLLUP), { passed: 2, failed: 2, pending: 2 })
  assert.deepEqual(countCheckRollup([]), { passed: 0, failed: 0, pending: 0 })
  assert.equal(countCheckRollup(undefined), undefined, 'an answer without the field says nothing')
})

test('the fingerprint’s counts by state are counted the same way', () => {
  const node = {
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                checkRunCountsByState: [
                  { state: 'SUCCESS', count: 1 },
                  { state: 'FAILURE', count: 1 },
                  { state: 'IN_PROGRESS', count: 1 },
                  { state: 'SKIPPED', count: 1 },
                ],
                statusContextCountsByState: [
                  { state: 'ERROR', count: 1 },
                  { state: 'PENDING', count: 1 },
                ],
              },
            },
          },
        },
      ],
    },
  }
  assert.deepEqual(countCheckRollupByState(node), countCheckRollup(ROLLUP))
  assert.deepEqual(countCheckRollupByState({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } }), {
    passed: 0,
    failed: 0,
    pending: 0,
  })
  assert.equal(countCheckRollupByState({}), undefined)
})

test('the state read and the watch read carry the counts', () => {
  const json = { number: 7, title: 'x', state: 'OPEN', isDraft: false, statusCheckRollup: ROLLUP }
  const state = parseStateView(json, 1)
  assert.ok(state.settled)
  assert.deepEqual(state.checkCounts, { passed: 2, failed: 2, pending: 2 })
  const watch = parseWatchView(json, 1)
  assert.ok(watch.settled)
  assert.deepEqual(watch.checkCounts, { passed: 2, failed: 2, pending: 2 })
  const bare = parseStateView({ number: 7, title: 'x', state: 'OPEN' }, 1)
  assert.ok(bare.settled)
  assert.equal(bare.checkCounts, undefined)
})

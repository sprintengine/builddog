// What a worker subscribed to outlives nothing. When its approval is taken
// away, the gate refuses the stops that the worker holds, so the host calls
// each service's own stop as the worker ends (worker-session.ts): a pull
// request watch lets go of its hold, and a usage-limit listener leaves the
// store.
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import { testDatabaseAt } from '../../../../tests/studio-database'
import { alive, startWorkerHarness, until, type WorkerHarness } from '../../../../tests/extension-workers'
import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import { createModulePullRequestRegistry } from '../../../main/module-host/module-pull-requests'
import { createModuleUsageLimitsRegistry } from '../../../main/module-host/module-usage-limits'
import { createUsageLimitsStore } from '../../../main/usage-limits/store'
import { createPullRequestRecord } from '../../pull-requests/pull-request-record'

const PR = 'https://github.com/acme/app/pull/7'

const WATCHER = `
let heard = []
const read = (handler) => ({ access: 'read', params: (value) => ({ ok: true, params: value }), handler })
exports.activate = (studio) => {
  studio.requireService({ key: 'pull-requests.module-service' }).watch(studio.moduleId, { url: '${PR}' }, (pullRequest) => {
    heard.push(pullRequest.state)
  })
  studio.registerMethods({ heard: read(async () => ({ ok: true, result: { heard, pid: process.pid } })) })
}
`

const LIMITS = `
let listening = false
const read = (handler) => ({ access: 'read', params: (value) => ({ ok: true, params: value }), handler })
exports.activate = async (studio) => {
  await studio.requireService({ key: 'usage-limits.module-service' }).onChanged(studio.moduleId, () => {})
  listening = true
  studio.registerMethods({ listening: read(async () => ({ ok: true, result: { listening, pid: process.pid } })) })
}
`

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

/** Call one of the worker's read methods until its answer is the one awaited. */
async function ask<T>(method: string, done: (result: T) => boolean): Promise<T> {
  let last: T | null = null
  for (let tries = 0; tries < 100; tries++) {
    const answer = await harness!.load.kernel.callModuleMethod({
      moduleId: 'local.board',
      method,
      access: 'read',
      params: {},
      clientId: 'test',
      invoker: ownerInvoker(),
    })
    if (answer.ok && answer.answer.ok) {
      last = answer.answer.result as T
      if (done(last)) return last
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`The worker never answered "${method}" as the test waited for: ${JSON.stringify(last)}.`)
}

test('a revoked worker’s pull request holds are let go, though the gate refuses its own stop', async () => {
  const record = createPullRequestRecord({
    database: testDatabaseAt(await mkdtemp(join(tmpdir(), 'pr-holds-'))),
    reads: {
      readPullRequestState: async () => ({
        settled: true,
        state: 'open',
        isDraft: false,
        stateAt: Date.now(),
        headRefName: 'feat/board',
        title: 'feat: a board',
        openedAt: Date.now(),
        number: 7,
      }),
      readPullRequestWatch: async () => ({ settled: false, reason: 'gh-failed' }),
      readRateLimitReset: async () => null,
    },
    logWarning: () => undefined,
  })
  // No hook of the host's lets go of the holds here: only the watch's own stop can.
  harness = startWorkerHarness(
    [{ id: 'board', main: WATCHER, permissions: ['pull-requests:read'] }],
    {},
    { 'pull-requests.module-service': createModulePullRequestRegistry({ record }) },
  )
  const { heard, pid } = await ask<{ heard: string[]; pid: number }>('heard', (answer) => answer.heard.length > 0)
  assert.deepEqual(heard, ['open'], 'the watch heard the pull request')
  assert.ok(record.watchedUrls().includes(PR), 'the worker holds it')

  harness.revoke('local.board')
  await until(() => !alive(pid), 5_000, 'its process to exit')
  await until(() => !record.watchedUrls().includes(PR), 2_000, 'the hold to be let go')
  record.dispose()
})

test('a revoked worker’s usage-limit listener leaves the store, though the gate refuses its own stop', async () => {
  const store = createUsageLimitsStore()
  let listeners = 0
  const counted = {
    state: () => store.state(),
    rateLimit: (...args: Parameters<typeof store.rateLimit>) => store.rateLimit(...args),
    onChanged: (listener: Parameters<typeof store.onChanged>[0]) => {
      listeners += 1
      const stop = store.onChanged(listener)
      return () => {
        listeners -= 1
        stop()
      }
    },
  }
  harness = startWorkerHarness(
    [{ id: 'board', main: LIMITS, permissions: ['limits:read'], background: true }],
    {},
    { 'usage-limits.module-service': createModuleUsageLimitsRegistry({ store: counted }) },
  )
  const { pid } = await ask<{ listening: boolean; pid: number }>('listening', (answer) => answer.listening)
  assert.equal(listeners, 1, 'the worker listens')

  harness.revoke('local.board')
  await until(() => !alive(pid), 5_000, 'its process to exit')
  await until(() => listeners === 0, 2_000, 'the listener to leave the store')
})

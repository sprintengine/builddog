// A worker's pull request watches outlive nothing: when its approval is taken
// away, its own stop is refused by the gate, and the host lets go of every
// hold it had (`ended`, wired as server-modules.ts wires it).
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import { testDatabaseAt } from '../../../../tests/studio-database'
import { alive, startWorkerHarness, until, type WorkerHarness } from '../../../../tests/extension-workers'
import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import { createModulePullRequestRegistry } from '../../../main/module-host/module-pull-requests'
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

/**
 * The registry as the gate leaves it once the approval is gone: the stop that
 * a watch answered is refused. The test harness's gate reads a fixed list of
 * approvals, so the refusal is made here, where the gate would make it.
 */
function refusingItsStop(registry: ReturnType<typeof createModulePullRequestRegistry>) {
  return {
    ...registry,
    watch: (...args: Parameters<typeof registry.watch>) => {
      registry.watch(...args)
      return () => {
        throw new Error('Extension "local.board" was not approved for "pull-requests:read".')
      }
    },
  }
}

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

test('a revoked worker’s pull request holds are let go by the host, though its own stop is refused', async () => {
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
  harness = startWorkerHarness(
    [{ id: 'board', main: WATCHER, permissions: ['pull-requests:read'] }],
    { ended: (moduleId) => record.releaseHolder(moduleId) },
    { 'pull-requests.module-service': refusingItsStop(createModulePullRequestRegistry({ record })) },
  )
  let pid = 0
  let heard: string[] = []
  for (let tries = 0; heard.length === 0 && tries < 100; tries++) {
    const answer = await harness.load.kernel.callModuleMethod({
      moduleId: 'local.board',
      method: 'heard',
      access: 'read',
      params: {},
      clientId: 'test',
      invoker: ownerInvoker(),
    })
    if (answer.ok && answer.answer.ok) ({ heard, pid } = answer.answer.result as { heard: string[]; pid: number })
    if (heard.length === 0) await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.deepEqual(heard, ['open'], 'the watch heard the pull request')
  assert.ok(record.watchedUrls().includes(PR), 'the worker holds it')

  harness.approvals.delete('local.board')
  harness.workers.reconcile()
  await until(() => !alive(pid), 5_000, 'its process to exit')
  await until(() => !record.watchedUrls().includes(PR), 2_000, 'the hold to be let go')
  record.dispose()
})

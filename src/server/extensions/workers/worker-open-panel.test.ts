import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import type { ExtensionPanelOpenOrder } from '../../../main/module-host/main-host'
import { startWorkerHarness, type WorkerHarness } from '../../../../tests/extension-workers'

// `studio.openPanel` from a worker in its own process: the worker is told
// that it may open its panels, and its open reaches the windows' side with
// the extension's own id stamped on it.

const OPENER = `
const read = (handler) => ({ access: 'read', params: (value) => ({ ok: true, params: value }), handler })
exports.activate = (studio) => studio.registerMethods({
  open: read(async () => {
    const supported = studio.supports('open-panel')
    const answer = supported ? await studio.openPanel({ args: { card: 'c-7' } }) : null
    return { ok: true, result: { supported, answer } }
  }),
})
`

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

const open = () =>
  harness!.load.kernel.callModuleMethod({
    moduleId: 'local.opener',
    method: 'open',
    access: 'read',
    params: {},
    clientId: 'test',
    invoker: ownerInvoker(),
  })

test('a worker is told it may open its panels, and its open reaches the windows', async () => {
  const orders: ExtensionPanelOpenOrder[] = []
  harness = startWorkerHarness(
    [{ id: 'opener', main: OPENER }],
    {},
    {},
    {
      openExtensionPanel: async (order) => {
        orders.push(order)
        return { ok: true, revealed: true, panel: 'board' }
      },
    },
  )
  const answer = await open()
  assert.ok(answer.ok && answer.answer.ok, JSON.stringify(answer))
  assert.deepEqual(answer.answer.result, { supported: true, answer: { revealed: true } })
  assert.deepEqual(
    orders.map((order) => [order.moduleId, order.args]),
    [['local.opener', { card: 'c-7' }]],
  )
})

test('with no window opener wired, the worker is told it may not', async () => {
  harness = startWorkerHarness([{ id: 'opener', main: OPENER }])
  const answer = await open()
  assert.ok(answer.ok && answer.answer.ok, JSON.stringify(answer))
  assert.deepEqual(answer.answer.result, { supported: false, answer: null })
})

import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import type { ExtensionDoorNav } from '../../../../packages/extension-sdk/src/door-nav'
import { startWorkerHarness, type WorkerHarness } from '../../../../tests/extension-workers'

// `studio.setDoorNav` from a worker in its own process: the list of one of its
// frame doors reaches the server with the extension's own id stamped on it and
// without `selected`, which each client keeps for itself. A list that
// `studio.nav.set` would refuse, and a door that the server refuses, reject.

const BOARDS = `
const read = (handler) => ({ access: 'read', params: (value) => ({ ok: true, params: value }), handler })
exports.activate = (studio) => studio.registerMethods({
  publish: read(async (params) => {
    try {
      await studio.setDoorNav(params.door, params.nav)
      return { ok: true, result: { set: true } }
    } catch (error) {
      return { ok: true, result: { code: error.code, message: error.message } }
    }
  }),
})
`

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

const publish = (door: string, nav: unknown) =>
  harness!.load.kernel.callModuleMethod({
    moduleId: 'local.boards',
    method: 'publish',
    access: 'read',
    params: { door, nav },
    clientId: 'test',
    invoker: ownerInvoker(),
  })

test("a worker's list for its frame door reaches the server, stamped with the extension and without selected", async () => {
  const orders: Array<{ moduleId: string; doorId: string; nav: ExtensionDoorNav }> = []
  harness = startWorkerHarness(
    [{ id: 'boards', main: BOARDS }],
    {},
    {},
    {
      publishDoorNav: (order) => {
        orders.push(order)
        return order.doorId === 'boards' ? null : 'door "other" is not a frame door that says it.'
      },
    },
  )
  const nav = {
    items: [{ id: 'b1', label: 'Sketch', menu: [{ id: 'rename', label: 'Rename' }] }],
    selected: 'b1',
    create: { label: 'New board' },
  }
  const answer = await publish('boards', nav)
  assert.ok(answer.ok && answer.answer.ok, JSON.stringify(answer))
  assert.deepEqual(answer.answer.result, { set: true })
  assert.deepEqual(orders, [
    {
      moduleId: 'local.boards',
      doorId: 'boards',
      nav: { items: nav.items, create: { label: 'New board' } },
    },
  ])

  // The server refuses a door that does not say sidebarFromWorker.
  const other = await publish('other', nav)
  assert.ok(other.ok && other.answer.ok)
  assert.equal((other.answer.result as { code: string }).code, 'invalid_params')
  assert.match((other.answer.result as { message: string }).message, /is not a frame door/)

  // A list that studio.nav.set would refuse never reaches the server.
  const bad = await publish('boards', { items: [{ id: 'b1', label: '' }] })
  assert.ok(bad.ok && bad.answer.ok)
  assert.equal((bad.answer.result as { code: string }).code, 'invalid_params')
  assert.equal(orders.length, 2)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { afterEach, test } from 'vitest'

import {
  STUDIO_HOME_MACHINE_METHODS,
  type HomeMachineList,
  type HomeMachineState,
  type StudioGrant,
} from '../../../packages/studio-protocol/src/public'
import { tailnetDeviceGrant } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import type { TailnetDevice } from '../../shared/tailnet'
import { desktops } from '../home-machine/home-machine.test-helper'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { createStudioRpcRouter } from './studio-rpc-router'
import { createFakeBackend, connectLineClient, hello, OWNER_TOKEN, startTestServer } from './studio-rpc.test-helper'
import { createStudioUploads } from './studio-uploads'

// `homeMachine.*` as another of the owner's desktops, a device that is not the
// owner's own, and a window reach it. The service behind it is the real one,
// over a home folder and a data folder in a temporary folder.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const device = (scopes: string[]): StudioGrant =>
  tailnetDeviceGrant({ id: randomUUID(), name: 'laptop', scopes } as unknown as TailnetDevice)

type Answer = { ok: boolean; result?: any; error?: { code: string } } // eslint-disable-line @typescript-eslint/no-explicit-any
const code = (answer: Answer) => (answer.ok ? 'ok' : answer.error!.code)

function routerOf(home?: Parameters<typeof createStudioRpcRouter>[0]['homeMachine']) {
  const uploads = createStudioUploads()
  const router = createStudioRpcRouter({
    backend: createFakeBackend(),
    info: () => ({}) as never,
    uploads,
    ...(home ? { homeMachine: home } : {}),
  })
  cleanups.push(
    () => uploads.close(),
    () => router.close(),
  )
  return (asking: StudioGrant, method: string, params: unknown) =>
    router.handle(asking, method as never, params as never, {
      connectionId: 'c1',
      slot: 1,
      ownWindow: false,
    }) as Promise<Answer>
}

test('another desktop of the owner’s own lists, reads and sends, and a sent item is written once', async () => {
  const { a } = desktops('a')
  a.write('claude/CLAUDE.md', 'from home\n')
  await a.service.choose(a.environmentId)
  const ask = routerOf(a.service)
  const laptop = device(['machine:operate'])
  const list = (await ask(laptop, 'homeMachine.list', {})).result as HomeMachineList
  assert.deepEqual(
    list.items.map((item) => item.id),
    ['setup/claude-code/CLAUDE.md'],
  )

  const sent = JSON.stringify({
    home: '/Users/dev',
    items: [
      {
        id: 'setup/claude-code/CLAUDE.md',
        base: list.items[0]!.checksum,
        content: { data: Buffer.from('from the laptop\n').toString('base64') },
      },
    ],
  })
  const begun = await ask(laptop, 'uploads.begin', {
    mediaType: 'application/json',
    byteLength: sent.length,
    purpose: 'file',
  })
  assert.equal(code(begun), 'ok')
  const { uploadId } = begun.result as { uploadId: string }
  await ask(laptop, 'uploads.append', { uploadId, offset: 0, dataBase64: Buffer.from(sent).toString('base64') })
  const taken = await ask(laptop, 'homeMachine.send', { commandId: 'one', uploadId })
  assert.equal(taken.result.answers[0].result, 'taken')
  assert.equal(a.read('claude/CLAUDE.md'), 'from the laptop\n')
  // A retry hears the first answer, though the item is not what it was.
  a.write('claude/CLAUDE.md', 'edited since\n')
  assert.deepEqual(await ask(laptop, 'homeMachine.send', { commandId: 'one', uploadId }), taken)
  assert.equal(a.read('claude/CLAUDE.md'), 'edited since\n')
})

test('a device that is not the owner’s own is refused every method', async () => {
  const { a } = desktops('a')
  await a.service.choose(a.environmentId)
  const ask = routerOf(a.service)
  const params: Record<string, unknown> = {
    'homeMachine.state': {},
    'homeMachine.choose': { commandId: 'c', environmentId: a.environmentId },
    'homeMachine.setTakesPart': { commandId: 'c', takesPart: false },
    'homeMachine.trade': { commandId: 'c', choice: null },
    'homeMachine.poke': { commandId: 'c' },
    'homeMachine.list': {},
    'homeMachine.read': { ids: [] },
    'homeMachine.send': { commandId: 'c', uploadId: 'u' },
  }
  assert.deepEqual(Object.keys(params).sort(), Object.keys(STUDIO_HOME_MACHINE_METHODS).sort())
  const guest = device(['workspace:read', 'conversation:write', 'terminal:write'])
  for (const [method, given] of Object.entries(params))
    assert.ok(['owner_required', 'scope_required'].includes(code(await ask(guest, method, given))), method)
})

test('a machine that is not home has nothing to list, and one without the service says so', async () => {
  const { b } = desktops('b')
  const owner = device(['machine:operate'])
  assert.equal(code(await routerOf(b.service)(owner, 'homeMachine.list', {})), 'conflict')
  assert.equal(code(await routerOf()(owner, 'homeMachine.state', {})), 'unavailable')
})

test('a window follows the state as it changes', async () => {
  const { a } = desktops('a')
  const started = await startTestServer({ homeMachine: a.service })
  cleanups.push(() => started.dispose())
  const line = await connectLineClient(started.path)
  cleanups.push(() => line.close())
  line.send(hello({ token: OWNER_TOKEN }))
  const welcome = await line.next((frame) => frame.t === 'welcome')
  assert.ok(welcome.t === 'welcome' && welcome.capabilities.includes('home-machine'))
  line.send({ t: 'sub', id: 's1', topic: 'homeMachine.changed', params: {} })
  line.send({
    t: 'req',
    id: 'r1',
    method: 'homeMachine.choose',
    params: { commandId: 'c1', environmentId: a.environmentId },
  })
  const event = (await line.next((frame) => frame.t === 'push')) as unknown as { payload: HomeMachineState }
  assert.equal(event.payload.home?.here, true)
})

test('under a policy that switches the home machine off, only the state is answered, whoever asks', async () => {
  const { a } = desktops('a')
  a.write('claude/CLAUDE.md', 'from home\n')
  await a.service.choose(a.environmentId)
  const ask = routerOf(a.service)
  const laptop = device(['machine:operate'])
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { homeMachine: { enabled: false } } },
    fingerprint: 'test',
  } as Parameters<typeof setMachinePolicyForTests>[0])
  cleanups.push(() => setMachinePolicyForTests({ state: 'unmanaged' }))
  const params: Record<string, object> = {
    'homeMachine.choose': { commandId: 'c1', environmentId: a.environmentId },
    'homeMachine.setTakesPart': { commandId: 'c2', takesPart: true },
    'homeMachine.trade': { commandId: 'c3', choice: null },
    'homeMachine.poke': { commandId: 'c4' },
    'homeMachine.read': { ids: ['setup/claude-code/CLAUDE.md'] },
    'homeMachine.send': { commandId: 'c5', uploadId: 'none' },
  }
  for (const method of Object.keys(STUDIO_HOME_MACHINE_METHODS)) {
    const answer = (await ask(laptop, method, params[method] ?? {})) as Answer & { error?: { message: string } }
    if (method === 'homeMachine.state') {
      assert.match((answer.result as HomeMachineState).notAllowed ?? '', /^Acme has turned off/u)
      continue
    }
    assert.equal(code(answer), 'unavailable', method)
    assert.match(answer.error!.message, /^Acme has turned off sharing settings/u)
  }
})

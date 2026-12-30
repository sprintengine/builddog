import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import type { StudioProject, StudioProjects } from '../../../packages/studio-protocol/src/public'
import type { StudioProjectsDomain } from './studio-projects'
import { connectLineClient, hello, OWNER_TOKEN, pairFakeClient, startTestServer } from './studio-rpc.test-helper'

// `projects.*` over the owner socket: who may name which folder, one answer
// for a command that is sent twice, and a project's chat, which goes where the
// project says. What a project is made of is projects/projects.test.ts's.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const PROJECT: StudioProject = {
  id: 'p-1',
  slug: 'billing',
  name: 'Billing',
  glyph: 'chart',
  hue: 210,
  repositories: ['/Users/dev/acme'],
  createdAt: 1,
  updatedAt: 1,
  sortOrder: 0,
  work: { state: 'new', working: 0 },
}

function domain() {
  const listeners = new Set<(all: StudioProjects) => void>()
  const made: string[] = []
  const routines: unknown[][] = []
  const routineAsked = (asked: unknown[]) => {
    routines.push(asked)
    if (asked[1] === 'r-off')
      return { ok: false as const, error: { code: 'unavailable' as const, message: 'Acme does not allow it.' } }
    return asked[1] === 'r-1'
      ? ({ ok: true, result: undefined } as never)
      : { ok: false as const, error: { code: 'not_found' as const, message: 'No such routine.' } }
  }
  const projects: StudioProjectsDomain = {
    list: () => ({ projects: [PROJECT] }),
    onChanged(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async create({ picture: _picture, ...choices }) {
      made.push(choices.name)
      return { ok: true, result: { project: { ...PROJECT, ...choices } } }
    },
    update: async ({ picture: _picture, ...changes }) => ({
      ok: true,
      result: { project: { ...PROJECT, ...changes } },
    }),
    picture: async ({ picture }) =>
      picture === 'mark'
        ? { ok: true, result: { dataBase64: 'AAAA' } }
        : { ok: false, code: 'not_found', message: 'No such picture.' },
    delete: async () => ({ ok: false, code: 'not_found', message: 'Gone.' }),
    startChat: async (id, start) =>
      id === PROJECT.id
        ? start({ projectId: id, name: PROJECT.name, folder: '/Users/dev/acme' })
        : { ok: false, code: 'conflict', message: 'It has a chat.' },
    routines: {
      pauseRoutine: async (id, routineId, paused) => routineAsked([id, routineId, paused]),
      deleteRoutine: async (id, routineId) => routineAsked([id, routineId]),
    },
  }
  return { projects, made, routines, tell: (all: StudioProjects) => listeners.forEach((listener) => listener(all)) }
}

async function clientOf(started: Awaited<ReturnType<typeof startTestServer>>, token: string) {
  const client = await connectLineClient(started.path)
  cleanups.push(() => client.close())
  client.send(hello({ token }))
  const welcome = await client.next((frame) => frame.t === 'welcome')
  let n = 0
  const request = async (method: string, params: Record<string, unknown> = {}) => {
    const id = `r${(n += 1)}`
    client.send({ t: 'req', id, method, params })
    const answer = await client.next((frame) => frame.t === 'res' && frame.id === id)
    assert.ok(answer.t === 'res')
    return answer
  }
  return { client, request, capabilities: welcome.t === 'welcome' ? welcome.capabilities : [] }
}

test('projects are offered where they are kept, and a repeated create makes one', async () => {
  const { projects, made, tell } = domain()
  const started = await startTestServer({ projects })
  cleanups.push(() => started.dispose())
  const owner = await clientOf(started, OWNER_TOKEN)
  assert.ok(owner.capabilities.includes('projects'))
  const create = { name: 'Bills', glyph: 'chart', hue: 1, repositories: ['/anywhere'], commandId: 'c-1' }
  const [first, second] = [
    await owner.request('projects.create', create),
    await owner.request('projects.create', create),
  ]
  assert.ok(first.ok && second.ok)
  assert.deepEqual(first.result, second.result)
  assert.deepEqual(made, ['Bills'])
  const gone = await owner.request('projects.delete', { id: 'p-9', commandId: 'c-2' })
  assert.deepEqual(gone.ok ? null : [gone.error?.code, gone.error?.message], ['not_found', 'Gone.'])

  owner.client.send({ t: 'sub', id: 's1', topic: 'projects.changed', params: {} })
  await owner.client.next((frame) => JSON.stringify(frame).includes('"Billing"'))
  tell({ projects: [{ ...PROJECT, name: 'Invoices' }] })
  await owner.client.next((frame) => JSON.stringify(frame).includes('"Invoices"'))

  const without = await startTestServer({})
  cleanups.push(() => without.dispose())
  const silent = await clientOf(without, OWNER_TOKEN)
  assert.equal(silent.capabilities.includes('projects'), false)
  for (const [method, params] of [
    ['projects.list', {}],
    ['conversation.create', { projectId: 'p-1', prompt: 'Hi', commandId: 'c-3' }],
  ] as const) {
    const refused = await silent.request(method, params)
    assert.equal(refused.ok ? '' : refused.error?.code, 'unavailable')
  }
})

test('a client that is held to known folders names no other as a repository', async () => {
  const { projects, made } = domain()
  const started = await startTestServer({ projects })
  cleanups.push(() => started.dispose())
  const token = pairFakeClient(started.auth, 'phone', ['workspaces:read', 'workspaces:operate'])
  const phone = await clientOf(started, token)
  const looks = { name: 'Bills', glyph: 'chart', hue: 1 }
  const refused = await phone.request('projects.create', { ...looks, repositories: ['/etc'], commandId: 'c-1' })
  assert.equal(refused.ok ? '' : refused.error?.code, 'not_found')
  assert.deepEqual(made, [])
  assert.equal((await phone.request('projects.create', { ...looks, repositories: [], commandId: 'c-2' })).ok, true)
  // The project's own folder stays, whoever changes the rest of it.
  const kept = { id: 'p-1', repositories: ['/Users/dev/acme'], commandId: 'c-3' }
  // It reads a project's picture, by the name that the project gives.
  const picture = await phone.request('projects.picture', { id: 'p-1', picture: 'mark' })
  assert.deepEqual(picture.ok && picture.result, { dataBase64: 'AAAA' })
  const old = await phone.request('projects.picture', { id: 'p-1', picture: 'older' })
  assert.deepEqual(old.ok ? '' : old.error?.code, 'not_found')
  assert.equal((await phone.request('projects.update', kept)).ok, true)
  assert.equal(
    (await phone.request('projects.update', { ...kept, repositories: ['/etc'], commandId: 'c-4' })).ok,
    false,
  )
})

test("a project's chat is made in the project's folder, and a second one is refused in words", async () => {
  const { projects } = domain()
  const started = await startTestServer({ projects })
  cleanups.push(() => started.dispose())
  const owner = await clientOf(started, OWNER_TOKEN)
  await owner.request('conversation.create', { projectId: 'p-1', prompt: 'Hi', commandId: 'c-1' })
  const asked = started.backend.creates[0]!.request
  assert.deepEqual([asked.folder, asked.newChat, asked.projectId], ['/Users/dev/acme', true, undefined])
  const second = await owner.request('conversation.create', { projectId: 'p-2', prompt: 'Hi', commandId: 'c-2' })
  assert.deepEqual(second.ok ? null : [second.error?.code, second.error?.message], ['conflict', 'It has a chat.'])
})

test('a routine is paused and deleted once for each command, and one that is gone is said to be', async () => {
  const { projects, routines } = domain()
  const started = await startTestServer({ projects })
  cleanups.push(() => started.dispose())
  const owner = await clientOf(started, OWNER_TOKEN)
  const pause = { id: 'p-1', routineId: 'r-1', paused: true, commandId: 'c-1' }
  assert.equal((await owner.request('projects.routine.pause', pause)).ok, true)
  assert.equal((await owner.request('projects.routine.pause', pause)).ok, true)
  assert.equal((await owner.request('projects.routine.delete', { ...pause, commandId: 'c-2' })).ok, true)
  const gone = await owner.request('projects.routine.delete', { id: 'p-1', routineId: 'r-9', commandId: 'c-3' })
  assert.deepEqual(gone.ok ? null : [gone.error?.code, gone.error?.message], ['not_found', 'No such routine.'])
  const off = await owner.request('projects.routine.pause', { ...pause, routineId: 'r-off', commandId: 'c-4' })
  assert.deepEqual(off.ok ? null : [off.error?.code, off.error?.message], ['unavailable', 'Acme does not allow it.'])
  assert.deepEqual(routines, [
    ['p-1', 'r-1', true],
    ['p-1', 'r-1'],
    ['p-1', 'r-9'],
    ['p-1', 'r-off', true],
  ])
})

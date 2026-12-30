import assert from 'node:assert/strict'
import { test } from 'vitest'

import { StudioError, carryChat, keepChat, type ChatTransferProgress, type StudioClient } from '../src/public'

// Two servers that only keep what a move needs, and a client that carries between them.

const ID = '00000000-0000-4000-8000-000000000000'
const PACKAGE = Buffer.from('the whole chat')
const ARRIVAL = { workspaceId: 'ws-there', agentId: 'agent-there', branch: 'feat/x' }

type Steps = Record<string, (params: never) => unknown>

function machines(over: { source?: Steps; destination?: Steps } = {}) {
  const calls: string[] = []
  let locked = false
  let went: unknown = null
  let held = Buffer.alloc(0)
  let arrived: typeof ARRIVAL | null = null
  const side = (name: string, steps: Steps) => ({
    place: { environmentId: `env-${name}`, name },
    ask: async <T>(work: (client: StudioClient) => Promise<T>): Promise<T> =>
      work({
        rpc: new Proxy(
          {},
          {
            get: (_target, method: string) => async (params: never) => {
              calls.push(method.replace('chatTransfer.', ''))
              return steps[method.replace('chatTransfer.', '')]!(params)
            },
          },
        ),
      } as unknown as StudioClient),
  })
  const source = side('laptop', {
    begin: () => {
      locked = true
      return { transferId: ID, bytes: PACKAGE.length, cli: 'claude-code', name: 'laptop', again: false }
    },
    read: ({ offset }: { offset: number }) => ({
      dataBase64: PACKAGE.subarray(offset, offset + 5).toString('base64'),
    }),
    finish: ({ to }: { to: unknown }) => {
      went = to
      return {}
    },
    cancel: () => {
      locked = false
      return {}
    },
    ...over.source,
  })
  const make = () => (arrived = ARRIVAL)
  const destination = side('desk', {
    check: () => ({ arrived, name: 'desk' }),
    receive: ({ offset, dataBase64 }: { offset: number; dataBase64: string }) => {
      if (offset === held.length) held = Buffer.concat([held, Buffer.from(dataBase64, 'base64')])
      return { received: held.length }
    },
    arrive: () => {
      assert.deepEqual(held, PACKAGE)
      return make()
    },
    ...over.destination,
  })
  let ids = 0
  return {
    calls,
    make,
    state: () => ({ locked, went, arrived }),
    options: {
      chat: { workspaceId: 'ws', agentId: 'agent' },
      source,
      destination,
      project: 'ws-project',
      commandId: () => `c${++ids}`,
      wait: async () => undefined,
    },
  }
}
const lost = () => new StudioError('disconnected', 'The connection dropped.')
const once = (first: () => never) => {
  let done = false
  return () => {
    if (done) return false
    done = true
    return first()
  }
}

test('a chat is read from one machine, handed to the other, and the first is told where it went', async () => {
  let busy = 2
  const seen: ChatTransferProgress[] = []
  const waiting = machines({
    source: {
      begin: () => {
        if (busy-- > 0) throw new StudioError('busy', 'The agent is still working.')
        return { transferId: ID, bytes: PACKAGE.length, cli: 'claude-code', name: 'laptop', again: false }
      },
    },
  })
  const result = await carryChat({ ...waiting.options, onProgress: (progress) => seen.push(progress) })
  assert.deepEqual(result, { ok: true, arrival: ARRIVAL })
  assert.deepEqual(waiting.state().went, {
    environmentId: 'env-desk',
    name: 'desk',
    workspaceId: 'ws-there',
    agentId: 'agent-there',
  })
  assert.equal(seen.filter((progress) => progress.stage === 'waiting').length, 2)
  assert.deepEqual(seen.at(-1), { stage: 'arriving' })
  assert.ok(!waiting.calls.includes('cancel'))
})

test('a dropped connection is asked again, and a chat that arrived already is not sent twice', async () => {
  const drop = once(() => {
    throw lost()
  })
  const there = machines({
    destination: {
      arrive: () => {
        // It made the chat, and its answer was lost.
        there.make()
        drop()
        return ARRIVAL
      },
    },
  })
  assert.ok((await carryChat(there.options)).ok)
  assert.equal(there.calls.filter((call) => call === 'arrive').length, 2)

  there.calls.length = 0
  assert.ok((await carryChat(there.options)).ok)
  assert.deepEqual(there.calls, ['begin', 'check', 'finish'])
})

test('a refusal gives the chat back, and so does calling the move off', async () => {
  const refusing = machines({
    destination: { check: () => ({ arrived: null, name: 'desk', refused: 'codex is not installed on that machine.' }) },
  })
  assert.deepEqual(await carryChat(refusing.options), {
    ok: false,
    stayed: true,
    cancelled: false,
    message: 'codex is not installed on that machine.',
  })
  assert.equal(refusing.state().locked, false)

  const off = machines()
  const stop = new AbortController()
  const result = await carryChat({
    ...off.options,
    signal: stop.signal,
    onProgress: (progress) => {
      if (progress.stage === 'sending') stop.abort()
    },
  })
  assert.deepEqual(result, { ok: false, stayed: true, cancelled: true, message: '' })
  assert.equal(off.state().locked, false)
  assert.ok(!off.calls.includes('arrive'))
})

test('a chat that may have arrived stays locked until a person settles it', async () => {
  let away = true
  const silent = machines({
    destination: {
      arrive: () => {
        silent.make()
        throw lost()
      },
      check: () => {
        if (!away) return { arrived: ARRIVAL, name: 'desk' }
        away = false
        return { arrived: null, name: 'desk' }
      },
    },
  })
  const result = await carryChat(silent.options)
  assert.ok(!result.ok && !result.stayed)
  assert.ok(!silent.calls.includes('cancel'))
  // Kept here after all, but the other machine has it: it is there.
  assert.deepEqual(await keepChat({ ...silent.options, transferId: ID }), { ok: true, arrival: ARRIVAL })

  const gone = machines({
    destination: {
      check: () => {
        throw lost()
      },
    },
  })
  const kept = await keepChat({ ...gone.options, transferId: ID })
  // Nobody knows whether the other machine has it too, and the answer says so.
  assert.deepEqual(kept, { ok: false, stayed: true, cancelled: true, message: '', mayBeInBoth: true })

  const without = machines({ destination: { check: () => ({ arrived: null, name: 'desk' }) } })
  assert.deepEqual(await keepChat({ ...without.options, transferId: ID }), {
    ok: false,
    stayed: true,
    cancelled: true,
    message: '',
  })
})

test('a chat that an earlier try may have moved is not given back until the other machine is asked', async () => {
  const again = { transferId: ID, bytes: PACKAGE.length, cli: 'claude-code', name: 'laptop', again: true }
  const silent = machines({
    source: { begin: () => again },
    destination: {
      check: () => {
        throw lost()
      },
    },
  })
  const unanswered = await carryChat(silent.options)
  assert.ok(!unanswered.ok && !unanswered.stayed)
  assert.ok(!silent.calls.includes('cancel'))

  // To a third machine, while it is on its way to another: refused, and nothing is given back.
  const elsewhere = machines({
    source: {
      begin: () => {
        throw new StudioError('conflict', 'This chat is on its way to desk.')
      },
    },
  })
  const refused = await carryChat(elsewhere.options)
  assert.ok(!refused.ok && refused.message === 'This chat is on its way to desk.')
  assert.ok(!elsewhere.calls.includes('cancel'))

  // The other machine says that it has no such chat: now it goes back.
  const gone = machines({
    source: { begin: () => again },
    destination: { check: () => ({ arrived: null, name: 'desk', refused: 'No agent there.' }) },
  })
  const back = await carryChat(gone.options)
  assert.ok(!back.ok && back.stayed)
  assert.ok(gone.calls.includes('cancel'))
})

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { createElsewhereMachines } from './elsewhere-machines'
import { farMachine } from './elsewhere-machine.test-helper'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function setUp(far = farMachine()) {
  const tried = vi.fn(far.reach.clients.clientFor)
  const wake = vi.fn(async () => ({ ok: true as const }))
  const changed = vi.fn()
  const machines = createElsewhereMachines({
    clients: { ...far.reach.clients, clientFor: tried },
    place: far.reach.place,
    wake,
    changed,
  })
  const keep = (...ids: string[]) => machines.keep(new Map(ids.map((id) => [id, { wake: false }])))
  return { far, tried, wake, changed, machines, keep, id: far.environmentId }
}

test('a machine that is away is tried less and less often, and at once when something else reaches it', async () => {
  const { far, tried, machines, keep, id } = setUp()
  far.up = false
  keep(id)
  await vi.advanceTimersByTimeAsync(0)
  expect([tried.mock.calls.length, machines.failed(id), machines.up(id)]).toEqual([1, true, null])
  await vi.advanceTimersByTimeAsync(5_000)
  expect(tried).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(tried).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(tried).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(3_600_000)
  const before = tried.mock.calls.length
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(tried).toHaveBeenCalledTimes(before + 1)
  far.back()
  await vi.advanceTimersByTimeAsync(0)
  expect(machines.up(id)?.name).toBe('build-box')
  machines.close()
})

test('a connection is held while something is followed on it, and let go after', async () => {
  const { far, machines, keep, id } = setUp()
  keep(id)
  await vi.advanceTimersByTimeAsync(0)
  expect([...far.holds].map((hold) => hold.route)).toEqual([far.route])
  far.down()
  await vi.advanceTimersByTimeAsync(0)
  expect(machines.failed(id)).toBe(true)
  far.back()
  await vi.advanceTimersByTimeAsync(0)
  expect(far.holds.size).toBe(1)
  keep()
  expect(far.holds.size).toBe(0)
  machines.close()
})

test('only a machine that is needed for work is started when it rests, and one that is not known says so', async () => {
  const { machines, keep, wake, tried, id } = setUp()
  keep(id)
  await vi.advanceTimersByTimeAsync(0)
  expect(wake).not.toHaveBeenCalled()
  machines.keep(new Map())
  await machines.connect(id, true)
  expect(wake).toHaveBeenCalledOnce()
  tried.mockClear()
  expect(await machines.connect('env-nobody')).toMatchObject({ ok: false, code: 'unknown_environment' })
  expect(tried).not.toHaveBeenCalled()
  machines.close()
})

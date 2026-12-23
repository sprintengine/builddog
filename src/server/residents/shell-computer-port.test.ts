import { expect, test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { SERVER_EVENTS, SHELL_METHODS, type ResidentsWakeAnswer } from '../desktop/server-methods'
import { createShellComputerPort } from './shell-computer-port'

// The desktop's server's end of the long-lived agents' container, with a
// stand-in for the shell and for the connections to the server in it.

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const RUNNING = { state: 'running', steps: [], problem: null }
const ASLEEP = { state: 'stopped', steps: [], problem: null }

function clientOf() {
  let end = () => {}
  const client = { state: 'open', closed: new Promise<void>((resolve) => (end = resolve)) }
  return {
    client: client as unknown as StudioClient,
    end: () => {
      client.state = 'closed'
      end()
    },
  }
}

function setup(stateNow: unknown = { computer: { state: 'none', steps: [], problem: null }, machine: null }) {
  const calls: string[] = []
  const events = new Map<string, (payload: unknown) => void>()
  let connected: (route: string) => void = () => {}
  const world = {
    calls,
    current: clientOf(),
    reachable: true,
    ensure: { ok: true, machine: 'agents', environmentId: 'env-agents' } as ResidentsWakeAnswer,
    tell: (computer: unknown, machine: string | null = 'agents') =>
      events.get(SERVER_EVENTS.residentsComputer)!({ computer, machine }),
    connect: () => connected('ssh:agents'),
  }
  const port = createShellComputerPort({
    rpc: {
      call: async <T>(method: string) => {
        calls.push(method)
        if (method === SHELL_METHODS.residentsState) return stateNow as T
        if (method === SHELL_METHODS.residentsEnsure) return world.ensure as T
        if (method === SHELL_METHODS.residentsRemove) return { ok: false, message: 'Docker is not running.' } as T
        return { ok: true } as T
      },
      on: (event, listener) => events.set(event, listener),
    },
    environments: {
      owner: async (route) => {
        expect(route).toBe('ssh:agents')
        if (!world.reachable) throw new Error('not connected')
        return { client: world.current.client, label: 'agents' }
      },
      onConnected: (listener) => {
        connected = listener
        return () => true
      },
    },
  })
  const heard: string[] = []
  port.onChanged((computer) => heard.push(`${computer.state}${port.client() ? ' with a client' : ''}`))
  return { port, world, heard }
}

test('a wake answers once the connection to the server in it is there to use', async () => {
  const { port, world } = setup()
  await settle()
  expect(port.client()).toBeNull()
  expect(await port.wake()).toEqual({ ok: true, environmentId: 'env-agents' })
  expect(port.client()).toBe(world.current.client)
  world.ensure = { ok: false, message: 'Docker is not running.' }
  expect(await port.wake()).toEqual({ ok: false, message: 'Docker is not running.' })
})

test('a new connection is told though the state word stays, and so is one that ended', async () => {
  const { port, world, heard } = setup()
  await settle()
  world.tell(RUNNING)
  await settle()
  expect(heard).toEqual(['running', 'running with a client'])
  world.current.end()
  await settle()
  expect(heard.at(-1)).toBe('running')
  expect(port.client()).toBeNull()
  world.current = clientOf()
  world.connect()
  await settle()
  expect(heard).toHaveLength(4)
  expect(port.client()).toBe(world.current.client)
})

test('one that ran before this server started is reached without a wake', async () => {
  const { port, world } = setup({ computer: RUNNING, machine: 'agents' })
  await settle()
  await settle()
  expect(port.state()).toEqual(RUNNING)
  expect(port.client()).toBe(world.current.client)
  expect(world.calls).toEqual([SHELL_METHODS.residentsState])
})

test('what the shell refuses is said in its words, and a payload of another shape changes nothing', async () => {
  const { port, world } = setup({ computer: ASLEEP, machine: 'agents' })
  await settle()
  world.tell({ state: 'dancing' })
  expect(port.state()).toEqual(ASLEEP)
  await Promise.all([port.stop(), port.stop()])
  expect(await port.delete()).toEqual({ ok: false, message: 'Docker is not running.' })
  world.reachable = false
  expect((await port.wake()).ok).toBe(false)
})

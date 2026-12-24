import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { test } from 'vitest'

import { readTicket } from './studio-door'

test('a connection reset before the ticket is refused in words, not thrown at the process', async () => {
  const uncaught: Error[] = []
  const heard = (error: Error) => void uncaught.push(error)
  // The runner's own listeners would fail the run before the assertion says why.
  const others = process.listeners('uncaughtException')
  process.removeAllListeners('uncaughtException')
  process.on('uncaughtException', heard)
  const server = createServer((socket: Socket) => void setTimeout(() => socket.resetAndDestroy(), 20))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const stream = connect((server.address() as AddressInfo).port, '127.0.0.1')
    await once(stream, 'connect')
    await assert.rejects(readTicket(stream), /closed/u)
    assert.deepEqual(uncaught, [])
  } finally {
    process.off('uncaughtException', heard)
    for (const listener of others) process.on('uncaughtException', listener)
    server.close()
  }
})

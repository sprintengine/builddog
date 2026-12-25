import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { AppUpdater } from 'electron-updater'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { timeOutQuietRequests } from './update-request-timeout'

// Over electron-updater's own executor, so a version of it that asks for its
// timeouts some other way fails here. The request says what Electron's says:
// never `socket`, and `close` as soon as it is sent.

const LIMIT_MS = 60_000

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function send() {
  const executor = new ElectronHttpExecutor()
  timeOutQuietRequests({ httpExecutor: executor } as unknown as AppUpdater)
  const request = Object.assign(new EventEmitter(), {
    aborts: 0,
    abort() {
      request.aborts += 1
      request.emit('abort')
    },
  })
  const failures: string[] = []
  ;(
    executor as unknown as { addErrorAndTimeoutHandlers(request: unknown, reject: (error: Error) => void): void }
  ).addErrorAndTimeoutHandlers(request, (error) => failures.push(error.message))
  request.emit('close')
  return { request, failures }
}

test('a server that never answers is given up on after a minute', () => {
  const { request, failures } = send()
  vi.advanceTimersByTime(LIMIT_MS - 1)
  assert.deepEqual(failures, [])
  vi.advanceTimersByTime(1)
  assert.equal(failures.length, 1)
  assert.equal(request.aborts, 1)
})

test('a download goes on for as long as bytes arrive, and ends a minute after the last', () => {
  const { request, failures } = send()
  const response = new EventEmitter()
  request.emit('response', response)
  for (let chunk = 0; chunk < 10; chunk += 1) {
    vi.advanceTimersByTime(LIMIT_MS - 1)
    response.emit('data', Buffer.alloc(1))
  }
  assert.deepEqual(failures, [])
  vi.advanceTimersByTime(LIMIT_MS)
  assert.equal(failures.length, 1)
})

test('a request that has ended is left alone, while its file is checked and unpacked', () => {
  for (const end of ['end', 'aborted'] as const) {
    const { request, failures } = send()
    const response = new EventEmitter()
    request.emit('response', response)
    response.emit('data', Buffer.alloc(1))
    response.emit(end)
    vi.advanceTimersByTime(LIMIT_MS * 10)
    assert.deepEqual(failures, [])
    assert.equal(request.aborts, 0)
  }
  // One aborted to follow a redirect: the request to the new address is timed on its own.
  const { request, failures } = send()
  request.abort()
  vi.advanceTimersByTime(LIMIT_MS * 10)
  assert.deepEqual(failures, [])
})

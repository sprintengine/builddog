import { afterEach, expect, test, vi } from 'vitest'
import type * as Monaco from 'monaco-editor'

import { createMonacoLoader } from './monacoLoader'

// What is under test is when the runtime is imported and what callers get, not
// Monaco itself, so the instance is a marker object.
const instance = { bundled: true } as unknown as typeof Monaco

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetModules()
})

test('the import starts once, and callers that come early wait and then get the editor', async () => {
  const runtime = deferred<{ monacoReady: Promise<typeof Monaco> }>()
  const importRuntime = vi.fn(() => runtime.promise)
  const loader = createMonacoLoader(importRuntime, () => undefined)
  const states: string[] = []
  loader.subscribe(() => states.push(loader.state()))

  expect(loader.state()).toBe('idle')
  const first = loader.load()
  const second = loader.load()
  expect(importRuntime).toHaveBeenCalledTimes(1)
  expect(loader.state()).toBe('loading')

  runtime.resolve({ monacoReady: Promise.resolve(instance) })
  expect(await first).toBe(instance)
  expect(await second).toBe(instance)
  expect(await loader.load()).toBe(instance)
  expect(importRuntime).toHaveBeenCalledTimes(1)
  expect(states).toEqual(['loading', 'ready'])
})

test('a failed import is reported, and the next call tries again', async () => {
  const failure = new Error('chunk not found')
  const importRuntime = vi
    .fn<() => Promise<{ monacoReady: Promise<typeof Monaco> }>>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ monacoReady: Promise.resolve(instance) })
  const report = vi.fn()
  const loader = createMonacoLoader(importRuntime, report)

  await expect(loader.load()).rejects.toBe(failure)
  expect(report).toHaveBeenCalledWith(failure)
  expect(loader.state()).toBe('failed')

  expect(await loader.load()).toBe(instance)
  expect(importRuntime).toHaveBeenCalledTimes(2)
  expect(loader.state()).toBe('ready')
})

test('the window starts Monaco only after it has painted, and is then known to serve it', async () => {
  const frames: Array<() => void> = []
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  // The runtime's own module needs a DOM; a stand-in shows when it is asked for.
  const imported = vi.fn()
  vi.doMock('./monacoRuntime', () => {
    imported()
    return { monacoReady: Promise.resolve(instance) }
  })
  const { loadMonacoAfterFirstPaint, monacoLoader, monacoServedHere } = await import('./monacoLoader')

  expect(monacoServedHere()).toBe(false)
  loadMonacoAfterFirstPaint()
  expect(monacoServedHere()).toBe(true)
  expect(monacoLoader.state()).toBe('idle')

  frames.shift()!()
  frames.shift()!()
  expect(monacoLoader.state()).toBe('idle')
  vi.runAllTimers()
  expect(monacoLoader.state()).toBe('loading')
  // The same import as the one already started.
  expect(await monacoLoader.load()).toBe(instance)
  expect(monacoLoader.state()).toBe('ready')
  expect(imported).toHaveBeenCalledTimes(1)
})

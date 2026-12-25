import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'vitest'
import { outliveGpuCrashes } from './gpu-crash-limit'

function fakeApp() {
  const switches: string[] = []
  const app = Object.assign(new EventEmitter(), {
    ready: true,
    lastFallback: false,
    isReady: () => app.ready,
    getGPUInfo: () => (app.lastFallback ? Promise.reject(new Error('GPU access not allowed.')) : Promise.resolve({})),
    commandLine: { appendSwitch: (name: string) => switches.push(name) },
  })
  outliveGpuCrashes(app as never)
  const gone = async (type: string) => {
    app.emit('child-process-gone', {}, { type })
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { app, switches, gone }
}

test('the crash limit goes once Chromium has no fallback left, and only once', async () => {
  const { app, switches, gone } = fakeApp()
  await gone('GPU')
  assert.deepEqual(switches, [], 'it can still fall back to drawing in software')
  app.lastFallback = true
  await gone('Utility')
  assert.deepEqual(switches, [], 'another process is not the graphics one')
  app.ready = false
  await gone('GPU')
  assert.deepEqual(switches, [], 'before the app is ready a refusal says nothing')
  app.ready = true
  await gone('GPU')
  await gone('GPU')
  assert.deepEqual(switches, ['disable-gpu-process-crash-limit'])
})

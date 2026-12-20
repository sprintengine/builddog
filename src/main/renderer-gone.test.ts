import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'vitest'

import type { DiagnosticLogInput } from '../shared/electron-api'
import { RENDERER_RELOAD_COOLDOWN_MS, reloadWhenRendererGone } from './renderer-gone'

// A window's page stands in as an emitter of `render-process-gone`, with the
// details Electron sends; the clock and the diagnostics log are the test's.
function harness() {
  const contents = new EventEmitter()
  const logged: DiagnosticLogInput[] = []
  let reloads = 0
  let clock = 1_000
  reloadWhenRendererGone(contents, {
    window: 'workspace primary',
    reload: () => void reloads++,
    now: () => clock,
    log: async (input) => void logged.push(input),
  })
  return {
    logged,
    reloads: () => reloads,
    advance: (ms: number) => void (clock += ms),
    gone: async (reason: string, exitCode = 5) => {
      contents.emit('render-process-gone', {}, { reason, exitCode })
      // The reload waits for the other listeners of the same event.
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
}

test('a crashed renderer reloads its page and is written to the diagnostics log', async () => {
  const h = harness()
  await h.gone('crashed', 5)
  assert.equal(h.reloads(), 1)
  assert.equal(h.logged.length, 1)
  assert.equal(h.logged[0].level, 'error')
  assert.match(h.logged[0].message, /crashed, exit code 5/)
  assert.deepEqual(JSON.parse(h.logged[0].details ?? ''), {
    window: 'workspace primary',
    reason: 'crashed',
    exitCode: 5,
    reloads: true,
  })
})

test('a renderer that exits cleanly is logged and not reloaded', async () => {
  const h = harness()
  await h.gone('clean-exit', 0)
  assert.equal(h.reloads(), 0)
  assert.equal(h.logged.length, 1)
  assert.equal(h.logged[0].level, 'info')
})

test('a renderer that dies again soon after a reload is left as it is, and reloads again once the cool-down passes', async () => {
  const h = harness()
  await h.gone('crashed')
  h.advance(RENDERER_RELOAD_COOLDOWN_MS - 1)
  await h.gone('crashed')
  assert.equal(h.reloads(), 1)
  assert.equal(h.logged.length, 2, 'every death is logged, reloaded or not')
  assert.match(h.logged[1].message, /left as it is/)
  h.advance(1)
  await h.gone('oom')
  assert.equal(h.reloads(), 2)
})

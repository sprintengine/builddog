import assert from 'node:assert/strict'
import { test } from 'vitest'

import { openChatInNewWindow, type ChatInNewWindowDeps } from './chatInNewWindow'

const chat = { chatId: 'rw1', route: 'tailnet:pair-1', environmentId: 'env-desk-b-00000000000001' }

function harness(made: { ok: true } | { ok: false; message: string }, options: { sourceKnown?: boolean } = {}) {
  const calls: string[] = []
  const deps: ChatInNewWindowDeps = {
    sourceWindowId: 'win-a',
    primaryWindowId: 'primary',
    windowKnown: () => options.sourceKnown !== false,
    holdSourceOpen: (work) => {
      calls.push('hold win-a open')
      return work().finally(() => calls.push('release win-a'))
    },
    newWindowId: 'win-new',
    registerWindow: (id) => void calls.push(`register ${id}`),
    openChatInWindow: (windowId, _chat, options) => {
      calls.push(
        `open in ${windowId}${options.newWindow ? ' (new)' : ''}${options.activate === false ? ' behind' : ''}`,
      )
      return Promise.resolve('env-desk-b-00000000000001:rw1')
    },
    createWindow: (id) => {
      calls.push(`create ${id}`)
      return Promise.resolve(made)
    },
    restoreSourceActive: () => void calls.push('restore win-a'),
    reportFailure: (message) => void calls.push(`report ${message}`),
  }
  return { deps, calls }
}

test('a new window that is made holds the chat', async () => {
  const { deps, calls } = harness({ ok: true })
  assert.equal(await openChatInNewWindow(chat, deps), 'env-desk-b-00000000000001:rw1')
  assert.deepEqual(calls, [
    'hold win-a open',
    'register win-new',
    'open in win-new (new)',
    'create win-new',
    'release win-a',
  ])
})

test('a new window that could not be made gives the chat back to the window it was asked from', async () => {
  const { deps, calls } = harness({ ok: false, message: 'no display' })
  assert.equal(await openChatInNewWindow(chat, deps), null, 'the open did not land')
  assert.deepEqual(calls, [
    'hold win-a open',
    'register win-new',
    'open in win-new (new)',
    'create win-new',
    'open in win-a behind',
    'report no display',
    'restore win-a',
    'release win-a',
  ])
})

test('a window that throws while being made is a failure too', async () => {
  const { deps, calls } = harness({ ok: true })
  deps.createWindow = () => Promise.reject(new Error('crashed'))
  assert.equal(await openChatInNewWindow(chat, deps), null)
  assert.ok(calls.includes('report crashed'))
})

test("a detached window's only chat whose new window could not be made goes back to that window, never the failed one", async () => {
  // The open emptied the source window, so the registry dropped it; the
  // window itself stayed open (it held off closing) and gets its chat back.
  const { deps, calls } = harness({ ok: false, message: 'no display' }, { sourceKnown: false })
  assert.equal(await openChatInNewWindow(chat, deps), null)
  assert.ok(calls.includes('open in win-a (new)'), 'made again in the source window, in front')
  assert.ok(!calls.some((call) => call.startsWith('open in primary')), 'not the primary, since it landed')
  assert.ok(calls.indexOf('release win-a') > calls.indexOf('open in win-a (new)'), 'held open until it was back')
})

test('when the source window cannot take it back either, the chat goes to the primary window', async () => {
  const { deps, calls } = harness({ ok: false, message: 'no display' }, { sourceKnown: false })
  const open = deps.openChatInWindow
  deps.openChatInWindow = (windowId, target, options) =>
    windowId === 'win-a'
      ? (calls.push('open in win-a refused'), Promise.resolve(null))
      : open(windowId, target, options)
  assert.equal(await openChatInNewWindow(chat, deps), null)
  assert.ok(calls.includes('open in primary'))
})

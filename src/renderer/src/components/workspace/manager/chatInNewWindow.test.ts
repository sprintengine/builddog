import assert from 'node:assert/strict'
import { test } from 'vitest'

import { openChatInNewWindow, type ChatInNewWindowDeps } from './chatInNewWindow'

const chat = { chatId: 'rw1', route: 'tailnet:pair-1', environmentId: 'env-desk-b-00000000000001' }

function harness(made: { ok: true } | { ok: false; message: string }) {
  const calls: string[] = []
  const deps: ChatInNewWindowDeps = {
    sourceWindowId: 'win-a',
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
  assert.deepEqual(calls, ['register win-new', 'open in win-new (new)', 'create win-new'])
})

test('a new window that could not be made gives the chat back to the window it was asked from', async () => {
  const { deps, calls } = harness({ ok: false, message: 'no display' })
  assert.equal(await openChatInNewWindow(chat, deps), null, 'the open did not land')
  assert.deepEqual(calls, [
    'register win-new',
    'open in win-new (new)',
    'create win-new',
    'open in win-a behind',
    'restore win-a',
    'report no display',
  ])
})

test('a window that throws while being made is a failure too', async () => {
  const { deps, calls } = harness({ ok: true })
  deps.createWindow = () => Promise.reject(new Error('crashed'))
  assert.equal(await openChatInNewWindow(chat, deps), null)
  assert.equal(calls.at(-1), 'report crashed')
})

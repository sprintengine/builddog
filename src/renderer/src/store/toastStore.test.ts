import assert from 'node:assert/strict'
import { beforeEach, test } from 'vitest'

import { showToast, useToastStore } from './toastStore'

beforeEach(() => useToastStore.setState({ toasts: [] }))

const ids = () => useToastStore.getState().toasts.map((toast) => toast.id)

test('a full corner sheds the oldest polite toast first', () => {
  for (let i = 0; i < 6; i++) showToast({ id: `polite-${i}`, tone: 'good', title: `Done ${i}` })
  showToast({ id: 'error', tone: 'error', title: 'It failed' })
  assert.deepEqual(ids(), ['polite-1', 'polite-2', 'polite-3', 'polite-4', 'polite-5', 'error'])
})

test('a toast that asked to stay is not shed while another can go, even under a run of errors', () => {
  showToast({ id: 'studio-server', tone: 'error', title: 'BuildDog server stopped', autoDismissMs: false })
  for (let i = 0; i < 6; i++) showToast({ id: `error-${i}`, tone: 'error', title: `Failed ${i}` })
  assert.equal(ids().length, 6)
  assert.ok(ids().includes('studio-server'), 'the sticky toast stays')
  assert.equal(ids().includes('error-0'), false, 'the oldest error that may go, goes')
})

// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { fakePairedStudios } from '../../../studio/environmentStudio.double'
import { wakeOnOpening } from './environmentChatWake'

const previous = (window as { api?: unknown }).api
afterEach(() => {
  ;(window as { api?: unknown }).api = previous
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

// Opening a snoozed chat of another environment wakes it there, on its own
// machine, as its row's Wake does; one not snoozed asks nothing, and this
// computer's own chat is the store's to wake.
test("opening another environment's snoozed chat wakes it on its machine", async () => {
  const api = {}
  ;(window as { api?: unknown }).api = api
  const studio = fakePairedStudios(api, { 'conversation.snooze': () => ({}) })
  wakeOnOpening({ route: 'tailnet:c1', machineName: 'desk-a', chatId: 'rw1', snoozedUntil: Date.now() + 60_000 })
  // A spent one too: its Woke mark goes with the opening.
  wakeOnOpening({ route: 'tailnet:c1', machineName: 'desk-a', chatId: 'rw2', snoozedUntil: Date.now() - 60_000 })
  wakeOnOpening({ route: 'tailnet:c1', machineName: 'desk-a', chatId: 'rw3', snoozedUntil: null })
  wakeOnOpening({ route: 'tailnet:c1', machineName: 'desk-a', chatId: 'rw4' })
  wakeOnOpening({ route: 'local', machineName: 'This computer', chatId: 'w1', snoozedUntil: Date.now() + 60_000 })
  await settle()
  assert.deepEqual(
    studio.writes().map(({ method, params }) => [method, params.workspaceId, params.until ?? null]),
    [
      ['conversation.snooze', 'rw1', null],
      ['conversation.snooze', 'rw2', null],
    ],
  )
})

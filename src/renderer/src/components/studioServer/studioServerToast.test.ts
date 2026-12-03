import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioServerPhase, StudioServerStatus } from '../../../../shared/studio-server-status'
import type { ShowToastInput } from '../../store/toastStore'
import { createStudioServerToast, STUDIO_SERVER_TOAST_ID } from './studioServerToast'

function follow() {
  const shown: ShowToastInput[] = []
  const dismissed: string[] = []
  const pressed: string[] = []
  const next = createStudioServerToast({
    show: (input) => shown.push(input),
    dismiss: (id) => dismissed.push(id),
    retry: () => pressed.push('retry'),
    openLog: () => pressed.push('open-log'),
  })
  const at = (phase: StudioServerPhase, reason: string | null = null) =>
    next({ phase, reason, pid: null, restarts: 0, startedAt: null } satisfies StudioServerStatus)
  return { shown, dismissed, pressed, at }
}

test('starting says nothing, however long it takes, and a ready server says nothing either', () => {
  const run = follow()
  run.at('starting')
  run.at('starting')
  run.at('running')
  assert.deepEqual(run.shown, [])
  assert.deepEqual(run.dismissed, [], 'nothing was shown, so nothing is taken back')
})

test('a crash shows one error toast that stays, with Retry and Open log, and goes once the server is ready', () => {
  const run = follow()
  run.at('running')
  run.at('reconnecting')
  assert.equal(run.shown.length, 1)
  const toast = run.shown[0]!
  assert.equal(toast.id, STUDIO_SERVER_TOAST_ID)
  assert.equal(toast.tone, 'error')
  assert.equal(toast.autoDismissMs, false)
  assert.equal(toast.title, 'BuildDog server stopped')
  assert.equal(toast.description, "Restarting it. Chats can't run until it's back.")
  assert.deepEqual(
    toast.actions?.map((action) => action.label),
    ['Retry', 'Open log'],
  )
  for (const action of toast.actions ?? []) action.run()
  assert.deepEqual(run.pressed, ['retry', 'open-log'])

  // The restart's own start, and a second crash in the same loop, raise nothing new.
  run.at('starting')
  run.at('reconnecting')
  assert.equal(run.shown.length, 1)

  run.at('running')
  assert.deepEqual(run.dismissed, [STUDIO_SERVER_TOAST_ID])
})

test('a server that gave up replaces the toast in place, with its reason under Details', () => {
  const run = follow()
  run.at('reconnecting')
  run.at('stopped', 'The BuildDog server failed to start 3 times.')
  assert.equal(run.shown.length, 2)
  const stopped = run.shown[1]!
  assert.equal(stopped.id, STUDIO_SERVER_TOAST_ID, 'the same id, so it replaces the first')
  assert.equal(stopped.description, "It couldn't restart on its own. Chats can't run until it does.")
  assert.equal(stopped.detail, 'The BuildDog server failed to start 3 times.')

  // Retry starts it again; a ready server takes the toast away.
  run.at('starting')
  run.at('running')
  assert.deepEqual(run.dismissed, [STUDIO_SERVER_TOAST_ID])

  // A later crash is news again.
  run.at('reconnecting')
  assert.equal(run.shown.length, 3)
})

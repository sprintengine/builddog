import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioServerPhase, StudioServerStatus } from '../../../../shared/studio-server-status'
import type { ShowToastInput } from '../../store/toastStore'
import { createStudioServerToast, offersRetry, STUDIO_SERVER_TOAST_ID } from './studioServerToast'

const status = (phase: StudioServerPhase, reason: string | null = null): StudioServerStatus => ({
  phase,
  reason,
  pid: null,
  restarts: 0,
  startedAt: null,
})

function follow() {
  const shown: ShowToastInput[] = []
  const dismissed: string[] = []
  const pressed: string[] = []
  // The corner as the store holds it: what was shown and not since dismissed.
  let onScreen = false
  const next = createStudioServerToast({
    show: (input) => {
      shown.push(input)
      onScreen = true
    },
    dismiss: (id) => {
      dismissed.push(id)
      onScreen = false
    },
    showing: () => onScreen,
    retry: () => pressed.push('retry'),
    openLog: () => pressed.push('open-log'),
  })
  const at = (phase: StudioServerPhase, reason: string | null = null) => next(status(phase, reason))
  const personDismisses = () => {
    onScreen = false
  }
  const retryBusy = () => shown.at(-1)?.actions?.find((action) => action.id === 'retry')?.busy === true
  return { shown, dismissed, pressed, at, personDismisses, retryBusy }
}

test('starting says nothing, however long it takes, and a ready server says nothing either', () => {
  const run = follow()
  run.at('starting')
  run.at('starting')
  run.at('running')
  assert.deepEqual(run.shown, [])
  assert.deepEqual(run.dismissed, [], 'nothing was shown, so nothing is taken back')
})

test('a stop on purpose (a quit, Restart to update) shows nothing, and Settings offers no Retry for it', () => {
  const run = follow()
  run.at('running')
  run.at('stopping')
  assert.deepEqual(run.shown, [])
  assert.equal(offersRetry(status('stopping')), false)
  assert.equal(offersRetry(status('stopped', 'It failed to start 3 times.')), true)
  assert.equal(offersRetry(status('reconnecting')), true)

  // A quit while the toast is up takes it away.
  run.at('reconnecting')
  run.at('stopping')
  assert.deepEqual(run.dismissed, [STUDIO_SERVER_TOAST_ID])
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
    ['Try again', 'Open log'],
  )
  for (const action of toast.actions ?? []) action.run()
  assert.deepEqual(run.pressed, ['retry', 'open-log'])

  run.at('running')
  assert.deepEqual(run.dismissed, [STUDIO_SERVER_TOAST_ID])
})

test('a start while the toast is up shows Retry busy, and the spinner goes when the start fails', () => {
  const run = follow()
  run.at('stopped', 'It failed to start 3 times.')
  assert.equal(run.retryBusy(), false)
  run.at('starting')
  assert.equal(run.shown.length, 2, 'shown again in place')
  assert.equal(run.shown[1]!.id, STUDIO_SERVER_TOAST_ID)
  assert.equal(run.retryBusy(), true)
  run.at('reconnecting')
  assert.equal(run.retryBusy(), false)
})

test('a crash loop does not raise a dismissed toast again, but a server that gives up does', () => {
  const run = follow()
  run.at('reconnecting')
  run.personDismisses()
  run.at('starting')
  run.at('reconnecting')
  run.at('starting')
  assert.equal(run.shown.length, 1, 'the same incident, dismissed')

  run.at('stopped', 'It failed to start 3 times.')
  assert.equal(run.shown.length, 2)
  const stopped = run.shown[1]!
  assert.equal(stopped.id, STUDIO_SERVER_TOAST_ID, 'the same id, so it replaces the first')
  assert.equal(stopped.description, "It couldn't restart on its own. Chats can't run until it does.")
  assert.equal(stopped.detail, 'It failed to start 3 times.')

  // Ready ends the incident; a later crash is news again.
  run.at('starting')
  run.at('running')
  run.at('reconnecting')
  assert.equal(run.shown.length, 4)
})

test('a Retry that fails straight back is shown, even after the toast was dismissed', () => {
  const run = follow()
  run.at('stopped', 'It failed to start 3 times.')
  run.personDismisses()
  // Retry from Settings: it starts, and fails straight back with the same reason.
  run.at('starting')
  run.at('stopped', 'It failed to start 3 times.')
  assert.equal(run.shown.length, 2)
  assert.equal(run.retryBusy(), false)

  // The same status pushed again with nothing in between is not news.
  run.at('stopped', 'It failed to start 3 times.')
  assert.equal(run.shown.length, 2)
  // A new reason is.
  run.at('stopped', 'Its data folder is not writable.')
  assert.equal(run.shown.length, 3)
})

// @vitest-environment jsdom
import assert from 'node:assert/strict'

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import type { AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { useToastStore } from '../../store/toastStore'

const opened = vi.hoisted(() => [] as unknown[])
const sync = vi.hoisted(() => ({
  state: null as AgentSyncState | null,
  settle: null as null | (() => Promise<AgentSyncState>),
}))
vi.mock('../../studio/agentSync', () => ({
  holdAgentSync: () => ({
    read: async () => sync.state,
    follow: () => () => undefined,
    settle: () => sync.settle!(),
    release: () => undefined,
  }),
}))
vi.mock('../auxWindows/openSetupCompareWindow', () => ({
  openSetupCompareWindow: (request: unknown) => {
    opened.push(request)
  },
}))

const { agentSyncWaitingToastId, showAgentSyncWaitingToasts, useAgentSyncWaitingToast } =
  await import('./useAgentSyncWaitingToast')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  opened.length = 0
})

const version = { id: 'b'.repeat(32), checksum: 'a'.repeat(64), lineage: [], aliases: [], at: 1 }

function waitingState(waiting: 'source' | 'conflict' | undefined, enabled = true, problem?: string): AgentSyncState {
  return {
    enabled,
    available: true,
    items: [
      {
        item: 'setup:claude-code',
        runtime: 'claude-code',
        folder: '~/.builddog/agents/claude',
        version,
        holds: null,
        ...(problem ? { problem } : {}),
        peers: [{ machineName: 'build-box', same: false, newer: false, ...(waiting ? { waiting } : {}) }],
      },
    ],
  }
}

test('two machines that first met with different setups: one toast that stays, with a link to compare and two equal answers', () => {
  const toasts = { showing: new Set<string>(), dismissed: new Set<string>() }
  const answers: unknown[] = []
  showAgentSyncWaitingToasts(waitingState('source'), toasts, (...answer) => answers.push(answer))
  const shown = useToastStore.getState().toasts
  assert.equal(shown.length, 1)
  const toast = shown[0]!
  assert.equal(toast.tone, 'warn')
  assert.equal(toast.title, "Claude Code's setup is different here and on build-box")
  assert.equal(toast.autoDismissMs, false)
  assert.deepEqual(
    toast.actions?.map((action) => [action.label, action.primary ?? false]),
    [
      ["Keep this machine's", false],
      ["Take build-box's", false],
    ],
  )
  // Compare is a link in the toast's body.
  const body = document.createElement('div')
  const bodyRoot = createRoot(body)
  act(() => bodyRoot.render(<>{toast.content}</>))
  const link = body.querySelector('button')!
  assert.equal(link.textContent, 'Compare the two setups')
  act(() => link.click())
  act(() => bodyRoot.unmount())
  assert.deepEqual(opened, [
    { target: { route: 'local', name: '' }, item: 'setup:claude-code', machineName: 'build-box' },
  ])
  toast.actions![1]!.run()
  assert.deepEqual(answers, [
    ['setup:claude-code', 'build-box', 'theirs', agentSyncWaitingToastId('setup:claude-code', 'build-box', 'source')],
  ])

  // The same state again does not show it twice.
  showAgentSyncWaitingToasts(waitingState('source'), toasts, () => undefined)
  assert.equal(useToastStore.getState().toasts.length, 1)

  // Once it no longer waits, whichever machine was answered on, the toast goes.
  showAgentSyncWaitingToasts(waitingState(undefined), toasts, () => undefined)
  assert.equal(useToastStore.getState().toasts.length, 0)
})

test('a setup changed on both machines is named as such', () => {
  showAgentSyncWaitingToasts(waitingState('conflict'), { showing: new Set(), dismissed: new Set() }, () => undefined)
  assert.equal(useToastStore.getState().toasts[0]!.title, "Claude Code's setup was changed here and on build-box")
})

test('a toast that the person dismissed is not shown again for the same wait, and sync that is off shows none', () => {
  const toasts = { showing: new Set<string>(), dismissed: new Set<string>() }
  showAgentSyncWaitingToasts(waitingState('source'), toasts, () => undefined)
  const toast = useToastStore.getState().toasts[0]!
  toast.onDismissPressed?.()
  useToastStore.getState().dismissToast(toast.id)
  showAgentSyncWaitingToasts(waitingState('source'), toasts, () => undefined)
  assert.equal(useToastStore.getState().toasts.length, 0)

  showAgentSyncWaitingToasts(
    waitingState('source', false),
    { showing: new Set(), dismissed: new Set() },
    () => undefined,
  )
  assert.equal(useToastStore.getState().toasts.length, 0)
})

test('a wait that ended and came back shows again, even after its toast was dismissed', () => {
  const toasts = { showing: new Set<string>(), dismissed: new Set<string>() }
  showAgentSyncWaitingToasts(waitingState('conflict'), toasts, () => undefined)
  const toast = useToastStore.getState().toasts[0]!
  toast.onDismissPressed?.()
  useToastStore.getState().dismissToast(toast.id)
  // The person answered in Settings, and later the setup was changed on both machines again.
  showAgentSyncWaitingToasts(waitingState(undefined), toasts, () => undefined)
  showAgentSyncWaitingToasts(waitingState('conflict'), toasts, () => undefined)
  assert.equal(useToastStore.getState().toasts.length, 1)
})

test('an answer that failed leaves the toast answerable, says why, and a problem on the item does not hide it', async () => {
  sync.state = waitingState('source')
  sync.settle = async () => {
    // The take could not read build-box, so the item now carries a problem, and the answer is refused.
    sync.state = waitingState('source', true, 'Could not read build-box.')
    throw new Error('Could not read build-box.')
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  function Probe() {
    useAgentSyncWaitingToast(true)
    return null
  }
  await act(async () => root.render(<Probe />))
  const id = agentSyncWaitingToastId('setup:claude-code', 'build-box', 'source')
  const waiting = () => useToastStore.getState().toasts.find((toast) => toast.id === id)
  await act(async () => waiting()!.actions![1]!.run())
  const toast = waiting()
  assert.ok(toast, 'the waiting toast is still there')
  assert.equal(
    toast.actions!.some((action) => action.busy),
    false,
  )
  const error = useToastStore.getState().toasts.find((each) => each.tone === 'error')
  assert.equal(error?.description, 'Could not read build-box.')

  // The state that follows, with the problem on the item, keeps the toast up.
  showAgentSyncWaitingToasts(sync.state, { showing: new Set(), dismissed: new Set() }, () => undefined)
  assert.ok(waiting())
  act(() => root.unmount())
})

test('a browser tab, which cannot open the diff window, shows the toast without the link to compare', () => {
  const held = (window as { api?: unknown }).api
  ;(window as { api?: unknown }).api = { clientCapabilities: ['terminals', 'previews'] }
  try {
    showAgentSyncWaitingToasts(waitingState('source'), { showing: new Set(), dismissed: new Set() }, () => undefined)
    const toast = useToastStore.getState().toasts[0]!
    assert.equal(toast.content, undefined)
    assert.equal(toast.actions?.length, 2)
  } finally {
    ;(window as { api?: unknown }).api = held
  }
})

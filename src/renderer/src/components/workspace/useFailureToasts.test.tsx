// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useNotificationStore } from '../../store/notificationStore'
import { useToastStore } from '../../store/toastStore'
import type { AppNotification, DiagnosticLogEntry } from '../../../../shared/workspace'
import { takeRequestedLogEntry } from '../../utils/logEntries'
import { arrivedEntries, useFailureToasts } from './useFailureToasts'

// With the bell gone, a failure is visible within a second: an error that
// reaches the window's log shows a toast with Open the log.

let root: Root
let host: HTMLDivElement
let opened = 0

function Probe({ onScreenWorkspaceId }: { onScreenWorkspaceId: string | null }): null {
  useFailureToasts({ onScreenWorkspaceId, openLog: () => (opened += 1), openChat: () => null })
  return null
}

function report(over: Partial<DiagnosticLogEntry>): DiagnosticLogEntry {
  return {
    id: 'r-1',
    timestamp: '2026-12-04T14:02:00.000Z',
    level: 'error',
    source: 'workspace',
    title: 'Could not push agent/chat-2efh',
    message: 'The remote rejected it.',
    ...over,
  }
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  opened = 0
  useNotificationStore.setState({ notifications: [] })
  useToastStore.setState({ toasts: [] })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test('a failure filed while the window is open shows a toast that opens the log', () => {
  act(() => root.render(<Probe onScreenWorkspaceId={null} />))
  act(() => {
    useNotificationStore.getState().addNotification(report({}))
  })
  const toasts = useToastStore.getState().toasts
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatchObject({ tone: 'error', title: 'Could not push agent/chat-2efh' })
  act(() => toasts[0].actions?.[0].run())
  expect(opened).toBe(1)
  expect(takeRequestedLogEntry(), 'the page opens on the failure that sent you').toBe('r-1')
  expect(useToastStore.getState().toasts, 'Open the log takes the toast down').toHaveLength(0)
})

test('a warning goes to the log quietly, and so does a failure the chat on screen shows', () => {
  act(() => root.render(<Probe onScreenWorkspaceId="ws-1" />))
  act(() => {
    useNotificationStore.getState().addNotification(report({ id: 'w', level: 'warning' }))
    useNotificationStore.getState().addNotification(report({ id: 'x', workspaceId: 'ws-1', agentId: 'agent-1' }))
  })
  expect(useToastStore.getState().toasts).toHaveLength(0)
  expect(useNotificationStore.getState().notifications.map((entry) => entry.id)).toEqual(['x', 'w'])
})

test('what the log held before the window started is not told again', () => {
  useNotificationStore.getState().addNotification(report({ id: 'old' }))
  act(() => root.render(<Probe onScreenWorkspaceId={null} />))
  expect(useToastStore.getState().toasts).toHaveLength(0)
})

test('arrivals come oldest first, and an unchanged list has none', () => {
  const a = { ...report({ id: 'a' }), read: false } satisfies AppNotification
  const b = { ...report({ id: 'b' }), read: false } satisfies AppNotification
  const c = { ...report({ id: 'c' }), read: false } satisfies AppNotification
  const before = [a]
  expect(arrivedEntries(before, before)).toEqual([])
  expect(arrivedEntries([c, b, a], before).map((entry) => entry.id)).toEqual(['b', 'c'])
})

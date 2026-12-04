// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { AppNotification } from '../../../../shared/workspace'
import type { ResolvedNotificationAction } from '../../utils/notificationActions'
import { LogSettingsView, logTimeLabel } from './LogSettingsTab'

// Settings ▸ Log: what went wrong, newest first, with filters, Copy, the
// details, and a way to the chat. It holds what the bell held.

let root: Root
let host: HTMLDivElement

const NOW = new Date(2026, 11, 4, 15, 0)

function entry(over: Partial<AppNotification>): AppNotification {
  return {
    id: 'e',
    timestamp: new Date(2026, 11, 4, 14, 2).toISOString(),
    level: 'error',
    source: 'workspace',
    title: 'Could not push agent/chat-2efh',
    message: 'The remote rejected it.',
    read: false,
    ...over,
  }
}

const ENTRIES: AppNotification[] = [
  entry({ id: 'push', details: 'remote: rejected (fetch first)', workspaceId: 'ws-1', workspaceName: 'Rebrand' }),
  entry({
    id: 'mcp',
    level: 'warning',
    source: 'marketplace',
    title: 'A plugin source has updates',
    message: 'Open Plugins and press Sync.',
    timestamp: new Date(2026, 11, 3, 12, 10).toISOString(),
  }),
]

let ran: string[] = []
let cleared = 0
let openedFolder = 0

function render(entries: AppNotification[], opts: { folder?: boolean; openId?: string } = {}): void {
  const resolveActions = (e: AppNotification): ResolvedNotificationAction[] =>
    e.workspaceId ? [{ id: 'reveal-workspace', label: 'Open the chat', run: () => void ran.push(e.id) }] : []
  act(() =>
    root.render(
      <LogSettingsView
        entries={entries}
        initialOpenId={opts.openId}
        onClear={() => (cleared += 1)}
        onOpenLogFolder={opts.folder === false ? undefined : () => (openedFolder += 1)}
        resolveActions={resolveActions}
        now={NOW}
      />,
    ),
  )
}

const rows = () => [...host.querySelectorAll<HTMLElement>('[data-log-entry]')]
const rowButton = (id: string) => host.querySelector<HTMLButtonElement>(`[data-log-entry="${id}"] > button`)!
const buttonNamed = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === name)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ran = []
  cleared = 0
  openedFolder = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test('each row is the time, the level as a word, where it came from, and what happened', () => {
  render(ENTRIES)
  expect(rows().map((row) => row.getAttribute('data-log-entry'))).toEqual(['push', 'mcp'])
  const first = rowButton('push').textContent ?? ''
  expect(first).toContain(logTimeLabel(ENTRIES[0].timestamp, NOW))
  expect(first).toContain('Error')
  expect(first).toContain('Chats')
  expect(first).toContain('Could not push agent/chat-2efh')
  expect(first).toContain('The remote rejected it.')
  expect(first).toContain('Rebrand')
  expect(rowButton('mcp').textContent).toContain('Warning')
  expect(rowButton('mcp').textContent).toContain('Plugins')
})

test('the newest row starts open, with its details, Copy and the way to its chat', () => {
  render(ENTRIES)
  expect(rowButton('push').getAttribute('aria-expanded')).toBe('true')
  expect(rowButton('mcp').getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('pre')?.textContent).toBe('remote: rejected (fetch first)')
  expect(buttonNamed('Copy')).toBeTruthy()
  act(() => buttonNamed('Open the chat')!.click())
  expect(ran).toEqual(['push'])
})

test('clicking a row opens it and closes the other; clicking it again closes it', () => {
  render(ENTRIES)
  act(() => rowButton('mcp').click())
  expect(rowButton('mcp').getAttribute('aria-expanded')).toBe('true')
  expect(rowButton('push').getAttribute('aria-expanded')).toBe('false')
  expect(buttonNamed('Open the chat'), 'a row with no chat offers none').toBeUndefined()
  act(() => rowButton('mcp').click())
  expect(rows().every((row) => row.getAttribute('data-open') === null)).toBe(true)
})

test('the filters say their counts and narrow the list', () => {
  render(ENTRIES)
  const labels = [...host.querySelectorAll('[role="radio"]')].map((radio) => radio.textContent)
  expect(labels).toEqual(['All 2', 'Errors 1', 'Warnings 1'])
  act(() => host.querySelectorAll<HTMLElement>('[role="radio"]')[2].click())
  expect(rows().map((row) => row.getAttribute('data-log-entry'))).toEqual(['mcp'])
})

test('an empty log says nothing went wrong, and offers no Copy all or Clear', () => {
  render([], { folder: false })
  expect(host.textContent).toContain('Nothing has gone wrong')
  expect(host.querySelector('[aria-label="Copy all"]')).toBeNull()
  expect(host.querySelector('[aria-label="More log actions"]')).toBeNull()
})

test('an older row says its day as well as its time', () => {
  expect(logTimeLabel(new Date(2026, 11, 4, 9, 5).toISOString(), NOW)).not.toMatch(/Dec/)
  expect(logTimeLabel(new Date(2026, 11, 3, 9, 5).toISOString(), NOW)).toMatch(/3 Dec|Dec 3/)
})

test('arriving from a toast opens the failure it named, not the newest row, and brings it into view', () => {
  const scrolled: string[] = []
  const proto = HTMLElement.prototype as unknown as { scrollIntoView?: unknown }
  const before = proto.scrollIntoView
  proto.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.getAttribute('data-log-entry') ?? '')
  }
  render(ENTRIES, { openId: 'mcp' })
  proto.scrollIntoView = before
  expect(scrolled).toEqual(['mcp'])
  expect(rowButton('mcp').getAttribute('aria-expanded')).toBe('true')
  expect(rowButton('push').getAttribute('aria-expanded')).toBe('false')
})

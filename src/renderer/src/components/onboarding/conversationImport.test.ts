import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ConversationImportFolder, ConversationImportSession } from '../../../../shared/electron-api'
import {
  defaultImportSelection,
  describeImportResult,
  describeTotals,
  folderCheckState,
  formatImportSize,
  importableCount,
  rangeSelection,
  sameSelection,
  selectionTotals,
  sessionKey,
  withFolder,
} from './conversationImport'

const NOW = Date.parse('2026-09-30T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000

function session(sessionId: string, overrides: Partial<ConversationImportSession> = {}): ConversationImportSession {
  return {
    source: 'claude-code',
    sessionId,
    title: sessionId,
    folderPath: '/Users/dev/acme-app',
    startedAt: NOW - DAY,
    updatedAt: NOW - DAY,
    imported: false,
    ...overrides,
  }
}

function folder(sessions: ConversationImportSession[]): ConversationImportFolder {
  return { folderPath: '/Users/dev/acme-app', name: 'acme-app', lastActiveAt: NOW, sessions }
}

test('the last week’s sessions that are not chats yet are ticked to begin with', () => {
  const folders = [
    folder([
      session('recent'),
      session('older', { updatedAt: NOW - 10 * DAY }),
      session('old', { updatedAt: NOW - 45 * DAY }),
      session('done', { imported: true }),
      session('grok', { source: 'grok' }),
    ]),
  ]
  assert.deepEqual([...defaultImportSelection(folders, NOW)].sort(), ['claude-code:recent', 'grok:grok'])
  assert.equal(importableCount(folders), 4)
})

test('each range holds the sessions last active within it, with their count and size', () => {
  const folders = [
    folder([
      session('hour', { updatedAt: NOW - 60 * 60 * 1000, size: 2_000_000 }),
      session('days', { updatedAt: NOW - 3 * DAY, size: 5_000_000 }),
      session('weeks', { updatedAt: NOW - 20 * DAY, size: 900_000_000 }),
      session('done', { updatedAt: NOW - 60 * 60 * 1000, size: 1, imported: true }),
    ]),
  ]
  const all = folders[0]!.sessions
  const day = rangeSelection(folders, 'day', NOW)
  const week = rangeSelection(folders, 'week', NOW)
  const month = rangeSelection(folders, 'month', NOW)
  assert.deepEqual([day.size, week.size, month.size], [1, 2, 3])
  assert.equal(describeTotals(selectionTotals(all, day)), 'One conversation, 2 MB')
  assert.equal(describeTotals(selectionTotals(all, week)), '2 conversations, 7 MB')
  assert.equal(describeTotals(selectionTotals(all, month)), '3 conversations, 907 MB')
  assert.equal(describeTotals(selectionTotals(all, new Set())), 'No conversations')
  assert.ok(sameSelection(week, defaultImportSelection(folders, NOW)))
  assert.ok(!sameSelection(week, month))
})

test('a size is said in the unit that keeps it short, and left out when a session does not say its own', () => {
  assert.equal(formatImportSize(300), '1 KB')
  assert.equal(formatImportSize(45_000), '45 KB')
  assert.equal(formatImportSize(1_234_567_890), '1.2 GB')
  const unsized = [session('a', { size: 10 }), session('b')]
  assert.deepEqual(selectionTotals(unsized), { count: 2, size: null })
  assert.equal(describeTotals(selectionTotals(unsized)), '2 conversations')
})

test('a folder’s box is ticked, mixed or clear by the sessions it offers', () => {
  const only = folder([session('a'), session('b'), session('done', { imported: true })])
  assert.equal(folderCheckState(only, new Set()), false)
  assert.equal(folderCheckState(only, new Set([sessionKey(session('a'))])), 'mixed')
  const all = withFolder(new Set(), only, true)
  assert.deepEqual([...all].sort(), ['claude-code:a', 'claude-code:b'], 'an imported session is never ticked')
  assert.equal(folderCheckState(only, all), true)
  assert.equal(withFolder(all, only, false).size, 0)
})

test('the toast an import ends with says what it made and what it could not', () => {
  const made = { source: 'codex' as const, sessionId: 'a', workspaceId: 'w', agentId: 'g' }
  assert.deepEqual(describeImportResult({ ok: true, imported: [made, made], skipped: 0, failed: [] }), {
    tone: 'neutral',
    title: 'Imported 2 conversations.',
  })
  const failure = { source: 'codex' as const, sessionId: 'b', title: 'Add caching', message: 'Disk full.' }
  assert.deepEqual(describeImportResult({ ok: true, imported: [made], skipped: 0, failed: [failure] }), {
    tone: 'neutral',
    title: 'Imported 1 conversation.',
    description: '1 conversation failed. Add caching: Disk full.',
  })
  assert.deepEqual(describeImportResult({ ok: true, imported: [], skipped: 0, failed: [failure] }), {
    tone: 'error',
    title: "Couldn't import 1 conversation.",
    description: 'Add caching: Disk full.',
  })
  assert.equal(
    describeImportResult({ ok: true, imported: [], skipped: 3, failed: [] }).title,
    'Those conversations are already chats here.',
  )
  assert.equal(describeImportResult({ ok: false, message: 'No home.' }).tone, 'error')
})

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { claudeProjectDirName, ensureResumableTranscript, transcriptCheckNote } from './claude-transcript-integrity'

const readWhole = vi.hoisted(() => vi.fn())

vi.mock('node:fs/promises', async (importActual) => {
  const actual = await importActual<typeof import('node:fs/promises')>()
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) => {
      readWhole(args[0])
      return actual.readFile(...args)
    },
  }
})

const cwd = '/Users/dev/acme-app'
const sessionId = '11111111-2222-3333-4444-555555555555'
let configDir: string

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'claude-transcript-'))
})
afterEach(() => rmSync(configDir, { recursive: true, force: true }))

function writeSession(rows: object[], dir = claudeProjectDirName(cwd)): string {
  const folder = join(configDir, 'projects', dir)
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${sessionId}.jsonl`)
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
  return path
}

function parents(path: string): Array<string | null> {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { parentUuid?: string | null })
    .map((row) => row.parentUuid ?? null)
}

test('the folder name is the cwd with every non-alphanumeric character as a dash', () => {
  expect(claudeProjectDirName('/Volumes/work drive/app.v2')).toBe('-Volumes-work-drive-app-v2')
})

test('an intact chain is left as it is, and its saved cost total is read', async () => {
  const path = writeSession([
    { type: 'user', uuid: 'a', parentUuid: null },
    { type: 'assistant', uuid: 'b', parentUuid: 'a' },
    { type: 'cost-state', totalCostUSD: 4.5 },
    { type: 'user', uuid: 'c', parentUuid: 'b' },
  ])
  const before = readFileSync(path, 'utf8')
  const check = await ensureResumableTranscript(configDir, cwd, sessionId)
  expect(check).toEqual({ kind: 'ok', savedCostUsd: 4.5 })
  expect(readFileSync(path, 'utf8')).toBe(before)
  expect(transcriptCheckNote(check)).toBeNull()
})

test('a long session is checked a piece at a time, and a parent written after its child is no gap', async () => {
  // Each line spans several reads of the file, and is cut inside a character.
  const text = 'é😀'.repeat(50_000)
  const rows = [
    { type: 'user', uuid: 'a', parentUuid: null, text },
    { type: 'assistant', uuid: 'c', parentUuid: 'b', text },
    { type: 'assistant', uuid: 'b', parentUuid: 'a', text },
    { type: 'cost-state', totalCostUSD: 1.25 },
  ]
  const path = writeSession(rows)
  readWhole.mockClear()
  expect(await ensureResumableTranscript(configDir, cwd, sessionId)).toEqual({ kind: 'ok', savedCostUsd: 1.25 })
  expect(readWhole).not.toHaveBeenCalled()

  writeSession([...rows, { type: 'user', uuid: 'e', parentUuid: 'lost', text }])
  expect(await ensureResumableTranscript(configDir, cwd, sessionId)).toMatchObject({
    kind: 'repaired',
    links: 1,
    savedCostUsd: 1.25,
  })
  expect(parents(path)).toEqual([null, 'b', 'a', null, 'b'])
  expect(readFileSync(path, 'utf8').split('\n').filter(Boolean).at(-1)).toContain(text)
})

test('an entry whose parent was never written is relinked to the entry before it, with a backup kept', async () => {
  const path = writeSession([
    { type: 'user', uuid: 'a', parentUuid: null },
    { type: 'assistant', uuid: 'b', parentUuid: 'a' },
    { type: 'user', uuid: 'side', parentUuid: 'b', isSidechain: true },
    // The assistant message holding this tool call was lost in a crash.
    { type: 'user', uuid: 'c', parentUuid: 'lost' },
    { type: 'assistant', uuid: 'd', parentUuid: 'c' },
  ])
  const check = await ensureResumableTranscript(configDir, cwd, sessionId, () => 42)
  expect(check).toMatchObject({ kind: 'repaired', links: 1, backupPath: `${path}.before-repair-42` })
  expect(parents(path)).toEqual([null, 'a', 'b', 'b', 'c'])
  expect(parents(`${path}.before-repair-42`)[3]).toBe('lost')
  expect(transcriptCheckNote(check)).toMatch(/A crash left a gap in Claude Code’s saved history for this chat, so/u)
  // Nothing else is left behind in the folder.
  expect(readdirSync(join(configDir, 'projects', claudeProjectDirName(cwd))).sort()).toEqual([
    `${sessionId}.jsonl`,
    `${sessionId}.jsonl.before-repair-42`,
  ])
})

test('a session filed under another folder (a long, hashed cwd) is still found', async () => {
  const longCwd = `/Users/dev/${'nested-folder/'.repeat(16)}acme-app`
  const path = writeSession(
    [
      { type: 'user', uuid: 'a', parentUuid: null },
      { type: 'user', uuid: 'b', parentUuid: 'gone' },
    ],
    '-Users-dev-nested-folder-shortened-1a2b3c',
  )
  expect(await ensureResumableTranscript(configDir, longCwd, sessionId)).toMatchObject({ kind: 'repaired', links: 1 })
  expect(parents(path)).toEqual([null, 'a'])
  // Its name is the CLI's to make, so nothing is copied under a name of ours.
  expect(readdirSync(join(configDir, 'projects'))).toEqual(['-Users-dev-nested-folder-shortened-1a2b3c'])
})

// A chat moved to another folder (conversation-move.ts) resumes from there,
// and the CLI looks for the session only in the folder kept for its cwd.
test('a session left under the folder a chat was moved from is copied to its new folder, with its sub-agents', async () => {
  const before = '/Users/dev/.builddog/chats/2026-11-08-make-an-app-ab12cd34'
  const original = writeSession(
    [
      { type: 'user', uuid: 'a', parentUuid: null },
      { type: 'assistant', uuid: 'b', parentUuid: 'a' },
    ],
    claudeProjectDirName(before),
  )
  const subagents = join(configDir, 'projects', claudeProjectDirName(before), sessionId, 'subagents')
  mkdirSync(subagents, { recursive: true })
  writeFileSync(join(subagents, 'agent-1.jsonl'), '{}\n')

  expect(await ensureResumableTranscript(configDir, cwd, sessionId)).toEqual({ kind: 'ok', savedCostUsd: null })
  const moved = join(configDir, 'projects', claudeProjectDirName(cwd))
  expect(readFileSync(join(moved, `${sessionId}.jsonl`), 'utf8')).toBe(readFileSync(original, 'utf8'))
  expect(readFileSync(join(moved, sessionId, 'subagents', 'agent-1.jsonl'), 'utf8')).toBe('{}\n')
  // The folder it ran in keeps what it had.
  expect(parents(original)).toEqual([null, 'a'])
})

test('a session with no file is reported missing and says nothing of its own', async () => {
  const check = await ensureResumableTranscript(configDir, cwd, sessionId)
  expect(check).toEqual({ kind: 'missing' })
  expect(transcriptCheckNote(check)).toBeNull()
})

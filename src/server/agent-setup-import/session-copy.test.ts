import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'

import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { agentSessionCopyShellLines, copyAgentSession } from './session-copy'

// Sessions in a home under a temporary folder, laid out as each runtime saves
// them. Nothing here touches the real home folder.

const ID = '6f1d2c3b-0000-4000-8000-1234567890ab'

function home(setup: 'builddog' | 'global' = 'builddog'): AgentConfigContext {
  return { home: mkdtempSync(join(tmpdir(), 'session-copy-')), env: {}, platform: process.platform, setup }
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

test("a Claude session is copied with its agents' folder, once", async () => {
  const ctx = home()
  const from = join(ctx.home, '.claude', 'projects', '-Users-dev-app')
  const to = join(ctx.home, '.builddog', 'agents', 'claude', 'projects', '-Users-dev-app')
  write(join(from, `${ID}.jsonl`), '{"type":"user"}\n')
  write(join(from, ID, 'subagents', 'agent-1.jsonl'), '{}\n')
  write(join(from, 'other.jsonl'), '{}\n')

  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx }), 'copied')
  assert.equal(readFileSync(join(to, `${ID}.jsonl`), 'utf8'), '{"type":"user"}\n')
  assert.ok(existsSync(join(to, ID, 'subagents', 'agent-1.jsonl')))
  // Only that session, and nothing left half named.
  assert.deepEqual(readdirSync(to).sort(), [ID, `${ID}.jsonl`].sort())

  writeFileSync(join(to, `${ID}.jsonl`), 'carried on\n')
  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx }), 'present')
  assert.equal(readFileSync(join(to, `${ID}.jsonl`), 'utf8'), 'carried on\n')
})

test('a Codex rollout is copied to the same day folder', async () => {
  const ctx = home()
  const rel = join('sessions', '2026', '12', '10', `rollout-2026-12-10T10-00-00-${ID}.jsonl`)
  write(join(ctx.home, '.codex', rel), '{}\n')
  assert.equal(await copyAgentSession({ runtime: 'codex', sessionId: ID, context: ctx }), 'copied')
  assert.ok(existsSync(join(ctx.home, '.builddog', 'agents', 'codex', rel)))
})

test('a session older than the time asked about stays, and one in neither folder is missing', async () => {
  const ctx = home()
  const file = join(ctx.home, '.claude', 'projects', 'p', `${ID}.jsonl`)
  write(file, '{}\n')
  const old = new Date('2026-11-01T00:00:00Z')
  utimesSync(file, old, old)
  const since = Date.parse('2026-12-01T00:00:00Z')
  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx, newerThan: since }), 'older')
  assert.equal(existsSync(join(ctx.home, '.builddog')), false)
  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: 'nothing-here', context: ctx }), 'missing')
  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: '../escape', context: ctx }), 'missing')
})

test('nothing is copied in global mode, or for a runtime whose sessions stay where they are', async () => {
  const ctx = home('global')
  write(join(ctx.home, '.claude', 'projects', 'p', `${ID}.jsonl`), '{}\n')
  assert.equal(await copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx }), 'stays')
  assert.equal(await copyAgentSession({ runtime: 'opencode', sessionId: ID, context: home() }), 'stays')
})

function runLines(lines: string[], homeDir: string, variable: string, folder: string): void {
  execFileSync('sh', ['-c', lines.join('\n')], { env: { PATH: process.env.PATH, HOME: homeDir, [variable]: folder } })
}

test.skipIf(process.platform === 'win32')('the shell lines copy the same sessions inside a WSL distribution', () => {
  const root = mkdtempSync(join(tmpdir(), 'session-shell-'))
  const claude = join(root, '.builddog', 'agents', 'claude')
  write(join(root, '.claude', 'projects', 'p', `${ID}.jsonl`), 'a\n')
  write(join(root, '.claude', 'projects', 'p', ID, 'tool-results', 'r.txt'), 'r\n')
  runLines(agentSessionCopyShellLines('claude-code', ID, 'builddog'), root, 'CLAUDE_CONFIG_DIR', claude)
  assert.equal(readFileSync(join(claude, 'projects', 'p', `${ID}.jsonl`), 'utf8'), 'a\n')
  assert.ok(existsSync(join(claude, 'projects', 'p', ID, 'tool-results', 'r.txt')))
  // Run again over its own copy, it leaves that copy alone.
  writeFileSync(join(claude, 'projects', 'p', `${ID}.jsonl`), 'b\n')
  runLines(agentSessionCopyShellLines('claude-code', ID, 'builddog'), root, 'CLAUDE_CONFIG_DIR', claude)
  assert.equal(readFileSync(join(claude, 'projects', 'p', `${ID}.jsonl`), 'utf8'), 'b\n')

  const codex = join(root, '.builddog', 'agents', 'codex')
  const rel = join('sessions', '2026', '12', '10', `rollout-x-${ID}.jsonl`)
  write(join(root, '.codex', rel), 'c\n')
  runLines(agentSessionCopyShellLines('codex', ID, 'builddog'), root, 'CODEX_HOME', codex)
  assert.equal(readFileSync(join(codex, rel), 'utf8'), 'c\n')

  assert.deepEqual(agentSessionCopyShellLines('claude-code', ID, 'global'), [])
  assert.deepEqual(agentSessionCopyShellLines('claude-code', "x'; rm -rf /", 'builddog'), [])
})

test('two copies of one session at once leave the first copy and what was written into it since', async () => {
  const ctx = home()
  write(join(ctx.home, '.claude', 'projects', 'p', `${ID}.jsonl`), 'old\n')
  const own = join(ctx.home, '.builddog', 'agents', 'claude', 'projects', 'p', `${ID}.jsonl`)
  const first = copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx }).then((result) => {
    appendFileSync(own, 'new turn\n')
    return result
  })
  const second = copyAgentSession({ runtime: 'claude', sessionId: ID, context: ctx })
  assert.deepEqual(await Promise.all([first, second]), ['copied', 'present'])
  assert.equal(readFileSync(own, 'utf8'), 'old\nnew turn\n')
})

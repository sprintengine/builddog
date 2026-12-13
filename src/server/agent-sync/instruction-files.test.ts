import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  INSTRUCTIONS_RUNTIMES,
  instructionsRuntimeOf,
  readCustomPath,
  resolveInstructionsPath,
  type InstructionsPathContext,
} from './instruction-files'

// Where each runtime's instructions file for BuildDog's agents is, for the
// machine's own user and system, and a person's choice of another file. Every path here is
// a placeholder: nothing reads the real home folder.

const mac: InstructionsPathContext = { home: '/Users/dev', env: {}, platform: 'darwin' }
const windows: InstructionsPathContext = { home: 'C:\\Users\\dev', env: {}, platform: 'win32' }

function pathOf(runtime: string, context: InstructionsPathContext, custom?: string | null): string {
  const entry = instructionsRuntimeOf(`instructions:${runtime}`)
  assert.ok(entry, runtime)
  return resolveInstructionsPath(entry, context, custom)
}

test('each runtime’s file is in its folder in BuildDog’s own setup by default', () => {
  assert.deepEqual(
    INSTRUCTIONS_RUNTIMES.map((entry) => entry.runtime),
    ['claude-code', 'codex', 'opencode', 'gemini', 'antigravity'],
  )
  assert.equal(pathOf('claude-code', mac), '/Users/dev/.builddog/agents/claude/CLAUDE.md')
  assert.equal(pathOf('codex', mac), '/Users/dev/.builddog/agents/codex/AGENTS.md')
  assert.equal(pathOf('opencode', mac), '/Users/dev/.builddog/agents/opencode/AGENTS.md')
  // Gemini CLI and Antigravity have no folder of their own in BuildDog yet.
  assert.equal(pathOf('gemini', mac), '/Users/dev/.gemini/GEMINI.md')
  // Antigravity reads both files in ~/.gemini; GEMINI.md is Gemini CLI's row.
  assert.equal(pathOf('antigravity', mac), '/Users/dev/.gemini/AGENTS.md')
})

test('the person’s own variables do not move the file that BuildDog’s agents read', () => {
  const env = {
    CLAUDE_CONFIG_DIR: ' /Users/dev/claude-work , /Users/dev/claude-home',
    CODEX_HOME: '/Users/dev/codex-home',
    XDG_CONFIG_HOME: '/Users/dev/xdg',
  }
  const moved = { ...mac, env }
  assert.equal(pathOf('claude-code', moved), '/Users/dev/.builddog/agents/claude/CLAUDE.md')
  assert.equal(pathOf('codex', moved), '/Users/dev/.builddog/agents/codex/AGENTS.md')
  assert.equal(pathOf('opencode', moved), '/Users/dev/.builddog/agents/opencode/AGENTS.md')
  assert.equal(pathOf('gemini', moved), '/Users/dev/.gemini/GEMINI.md')
})

test('on Windows the files are in the user’s profile, with its separators', () => {
  assert.equal(pathOf('claude-code', windows), 'C:\\Users\\dev\\.builddog\\agents\\claude\\CLAUDE.md')
  assert.equal(pathOf('codex', windows), 'C:\\Users\\dev\\.builddog\\agents\\codex\\AGENTS.md')
  assert.equal(pathOf('gemini', windows), 'C:\\Users\\dev\\.gemini\\GEMINI.md')
})

test('a file the person chose in Settings wins over the runtime’s own place', () => {
  assert.equal(pathOf('claude-code', mac, '/Users/dev/dotfiles/CLAUDE.md'), '/Users/dev/dotfiles/CLAUDE.md')
  assert.equal(pathOf('claude-code', mac, '~/dotfiles/agents.md'), '/Users/dev/dotfiles/agents.md')
  assert.equal(pathOf('codex', windows, '~\\dotfiles\\AGENTS.md'), 'C:\\Users\\dev\\dotfiles\\AGENTS.md')
  // It wins over the environment too.
  assert.equal(
    pathOf('codex', { ...mac, env: { CODEX_HOME: '/Users/dev/codex-home' } }, '/Users/dev/notes/AGENTS.md'),
    '/Users/dev/notes/AGENTS.md',
  )
  // No choice, an empty one, or a relative one leaves the runtime's own place.
  const own = '/Users/dev/.builddog/agents/claude/CLAUDE.md'
  assert.equal(pathOf('claude-code', mac, null), own)
  assert.equal(pathOf('claude-code', mac, '   '), own)
  assert.equal(pathOf('claude-code', mac, 'notes/CLAUDE.md'), own)
})

test('a typed path is read on this machine: absolute, or from the home folder', () => {
  assert.equal(readCustomPath('notes/CLAUDE.md', mac), null)
  assert.equal(readCustomPath('', mac), null)
  assert.equal(readCustomPath('~', mac), '/Users/dev')
  assert.equal(readCustomPath('/Users/dev/a/../b/CLAUDE.md', mac), '/Users/dev/b/CLAUDE.md')
  assert.equal(readCustomPath('C:\\notes\\CLAUDE.md', windows), 'C:\\notes\\CLAUDE.md')
  assert.equal(readCustomPath('C:\\notes\\CLAUDE.md', mac), null)
})

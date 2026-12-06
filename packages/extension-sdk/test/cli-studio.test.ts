import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { infoPath } from '../src/cli-studio.js'

// Which discovery file the commands that reach a running BuildDog read, when
// its data folder has more than one name for it.

test('the newest discovery file wins, and a tie keeps BuildDog’s name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-studio-info-'))
  try {
    const at = (name: string, seconds: number) => {
      writeFileSync(join(dir, name), '{}')
      utimesSync(join(dir, name), seconds, seconds)
    }
    assert.equal(infoPath(dir), null)
    at('sprintengine-studio-mcp-info.json', 1_000)
    assert.equal(infoPath(dir), join(dir, 'sprintengine-studio-mcp-info.json'), 'an older app writes only this one')
    at('builddog-mcp-info.json', 2_000)
    assert.equal(infoPath(dir), join(dir, 'builddog-mcp-info.json'))
    // An older app started after a newer one crashed: only the older names are fresh.
    at('sprintengine-studio-mcp-info.json', 3_000)
    assert.equal(infoPath(dir), join(dir, 'sprintengine-studio-mcp-info.json'))
    at('builddog-mcp-info.json', 3_000)
    assert.equal(infoPath(dir), join(dir, 'builddog-mcp-info.json'), 'a tie keeps the BuildDog name')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

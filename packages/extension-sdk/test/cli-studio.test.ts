import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { infoPath } from '../src/cli-studio.js'

// Which discovery file the commands that reach a running BuildDog read.

test('the discovery file is the one under BuildDog’s name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-studio-info-'))
  try {
    assert.equal(infoPath(dir), null)
    writeFileSync(join(dir, 'sprintengine-studio-mcp-info.json'), '{}')
    assert.equal(infoPath(dir), null, 'a file under another name is not read')
    writeFileSync(join(dir, 'builddog-mcp-info.json'), '{}')
    assert.equal(infoPath(dir), join(dir, 'builddog-mcp-info.json'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

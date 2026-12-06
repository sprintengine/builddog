import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

// The stdio bridge is a standalone script, so it runs here as a child process,
// with a home of its own in a scratch folder.
const BRIDGE_SCRIPT = join(process.cwd(), 'resources', 'automation', 'mcp-stdio-bridge.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function homeWith(folders: string[]): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'bridge-token-home-')))
  made.push(home)
  for (const folder of folders) mkdirSync(join(home, folder), { recursive: true })
  return home
}

function bridge(home: string, tokenFile: string): string {
  const run = spawnSync(process.execPath, [BRIDGE_SCRIPT, '--token-file', tokenFile], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
    timeout: 10_000,
  })
  return run.stderr
}

test('a token file in ~/.builddog is read from ~/.sprintengine while only that folder exists', () => {
  const home = homeWith(['.sprintengine'])
  // An empty file is refused by name, which shows the path the bridge read.
  writeFileSync(join(home, '.sprintengine', 'build-box.json'), '')
  const stderr = bridge(home, join(home, '.builddog', 'build-box.json'))
  assert.match(stderr, /\.sprintengine[\\/]build-box\.json is empty/u)
})

test('a token file in ~/.builddog is read from there once that folder exists', () => {
  const home = homeWith(['.sprintengine', '.builddog'])
  writeFileSync(join(home, '.builddog', 'build-box.json'), '')
  const stderr = bridge(home, join(home, '.builddog', 'build-box.json'))
  assert.match(stderr, /\.builddog[\\/]build-box\.json is empty/u)
})

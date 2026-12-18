import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { connectBuildDog, dataDirCandidates, infoPath } from '../src/cli-studio.js'
import { CliError } from '../src/cli-output.js'

// Which discovery file the commands that reach a running BuildDog read.

test('the discovery file is the one under BuildDog’s name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-studio-info-'))
  try {
    assert.equal(infoPath(dir), null)
    writeFileSync(join(dir, 'builddog-mcp-info.json'), '{}')
    assert.equal(infoPath(dir), join(dir, 'builddog-mcp-info.json'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A gateway that answers `initialize` and nothing else, listening on `socketPath`. */
async function gateway(socketPath: string): Promise<Server> {
  const server = createServer((socket) => {
    let buffered = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffered += chunk
      for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
        const message = JSON.parse(buffered.slice(0, at)) as { id?: number }
        buffered = buffered.slice(at + 1)
        if (message.id !== undefined)
          socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} })}\n`)
      }
    })
    socket.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => server.listen(socketPath, resolve))
  return server
}

function discovery(dataDir: string, socketPath: string, startedAt: string) {
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'builddog-mcp-info.json'), JSON.stringify({ socketPath, startedAt }))
}

test('on Linux the folders of a WSL or SSH server are searched, after the desktop app’s', () => {
  const home = mkdtempSync(join(tmpdir(), 'cli-studio-home-'))
  mkdirSync(join(home, '.local', 'share', 'builddog', 'data-b2'), { recursive: true })
  mkdirSync(join(home, '.local', 'share', 'builddog', 'data-a1'), { recursive: true })
  mkdirSync(join(home, '.local', 'share', 'builddog', 'runtime'), { recursive: true })
  const share = join(home, '.local', 'share', 'builddog')
  assert.deepEqual(dataDirCandidates({ platform: 'linux', env: {}, home }), [
    join(home, '.config', 'builddog'),
    join(share, 'data'),
    join(share, 'data-a1'),
    join(share, 'data-b2'),
  ])
  // A named folder is the only one tried.
  assert.deepEqual(dataDirCandidates({ platform: 'linux', env: { BUILDDOG_USER_DATA_DIR: '/srv/bd' }, home }), [
    '/srv/bd',
  ])
  assert.deepEqual(dataDirCandidates({ platform: 'linux', env: {}, home, dataDir: '/srv/other' }), ['/srv/other'])
  // $XDG_DATA_HOME is searched as well as the folder that a WSL server always uses.
  const xdg = dataDirCandidates({ platform: 'linux', env: { XDG_DATA_HOME: '/xdg/data' }, home })
  assert.ok(xdg.includes('/xdg/data/builddog/data'))
  assert.ok(xdg.includes(join(share, 'data-a1')))
})

test('the newest BuildDog whose socket answers is the one reached', async () => {
  const work = mkdtempSync(join(tmpdir(), 'cli-studio-wsl-'))
  const home = join(work, 'home')
  const share = join(home, '.local', 'share', 'builddog')
  const live = join(work, 'live.sock')
  const server = await gateway(live)
  try {
    // The profile that started last has left a discovery file, but its socket is gone.
    discovery(join(share, 'data-gone'), join(work, 'gone.sock'), '2026-12-18T10:00:00.000Z')
    discovery(join(share, 'data-0f3a'), live, '2026-12-18T09:00:00.000Z')
    mkdirSync(join(share, 'data'), { recursive: true })
    const studio = await connectBuildDog({ platform: 'linux', env: {}, home })
    try {
      assert.equal(studio.dataDir, join(share, 'data-0f3a'))
    } finally {
      studio.close()
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('with no BuildDog answering, studio_unavailable says so and names every folder that was tried', async () => {
  const work = mkdtempSync(join(tmpdir(), 'cli-studio-none-'))
  const home = join(work, 'home')
  const share = join(home, '.local', 'share', 'builddog')
  discovery(join(share, 'data-gone'), join(work, 'gone.sock'), '2026-12-18T10:00:00.000Z')
  const error = await connectBuildDog({ platform: 'linux', env: {}, home }).then(
    () => assert.fail('it connected'),
    (thrown: unknown) => thrown,
  )
  assert.ok(error instanceof CliError)
  assert.equal(error.code, 'studio_unavailable')
  assert.match(error.message, /^No running BuildDog was found\./)
  assert.ok(error.message.includes(`${join(home, '.config', 'builddog')}: it holds no discovery file.`))
  assert.ok(error.message.includes(`${join(share, 'data')}: it holds no discovery file.`))
  assert.ok(error.message.includes(`${join(share, 'data-gone')}: its socket did not answer`))
  assert.deepEqual(error.data?.tried, [
    join(home, '.config', 'builddog'),
    join(share, 'data'),
    join(share, 'data-gone'),
  ])
})

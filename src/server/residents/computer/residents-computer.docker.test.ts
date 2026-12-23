// The agents' computer for real: two agents and a person on one Chrome, in a
// container that is run as the agents' own is. What each does is in
// __fixtures__/computer-driver.ts, which runs inside.
//
// Runs with STUDIO_TEST_DOCKER=1, a Docker that answers, and an image that has
// Node, Chrome and agent-browser (`STUDIO_TEST_RESIDENTS_IMAGE`). Nothing is
// pulled or built.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { afterAll, test } from 'vitest'

const IMAGE = process.env.STUDIO_TEST_RESIDENTS_IMAGE || 'bd-agents-spike'
const DOCKER_TESTS =
  process.env.STUDIO_TEST_DOCKER === '1' &&
  spawnSync('docker', ['info']).status === 0 &&
  spawnSync('docker', ['image', 'inspect', IMAGE]).status === 0

const name = `builddog-test-${randomBytes(8).toString('hex')}`
const folder = mkdtempSync(join(tmpdir(), 'residents-driver-'))
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 150_000 })

afterAll(() => {
  if (DOCKER_TESTS) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
  rmSync(folder, { recursive: true, force: true })
})

test.skipIf(!DOCKER_TESTS)(
  'two agents share one browser, a person watches and takes control, and logins outlive it',
  async () => {
    const driver = join(folder, 'driver.cjs')
    await build({
      entryPoints: [join(__dirname, '__fixtures__', 'computer-driver.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['node-pty', 'electron'],
      outfile: driver,
      logLevel: 'error',
    })
    docker(
      ...['run', '-d', '--init', '--name', name, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
      ...[IMAGE, 'sleep', 'infinity'],
    )
    docker('cp', driver, `${name}:/tmp/driver.cjs`)
    const found = JSON.parse(docker('exec', name, 'node', '/tmp/driver.cjs')) as Record<string, never>

    // Each has a tab of its own, and a login is everyone's.
    assert.deepEqual(found.views, ['/moving?login=biscuit', '/moving?b'])
    assert.equal(found.sharedCookie, 'login=biscuit')
    assert.equal(found.firstStillThere, '/moving?login=biscuit')
    assert.deepEqual(found.afterClosingTab, ['/form?again', '/who'])
    // The command is the script, and serves nobody else.
    assert.match(found.loginShellFinds, /\.local\/bin\/agent-browser$/u)
    assert.match((found.stranger as { said: string }).said, /only for the agents/u)

    // One picture until it was seen, then one for each that was.
    assert.equal(found.beforeSeen, 1)
    assert.equal(found.afterFiveSeen, 6)
    assert.deepEqual(found.picture, { jpeg: 'ffd8', width: 1280, landscape: true })
    assert.equal(found.busyWhileWatched, true)
    assert.equal(found.busyAfter, false)

    // While the person has control: the agent's command waits, the other agent goes on, and typing reaches the page.
    const refused = found.refused as { code: number; said: string }
    assert.equal(refused.code, 1)
    assert.match(refused.said, /Wait until they hand back/u)
    assert.equal(found.otherAgentGoesOn, 'Who')
    assert.equal(found.typed, 'hellström')
    assert.equal(found.windowsFollowed, true)

    // A drop-down's choices are drawn in the page, one is picked, and the page is as it was after hand back.
    assert.equal(found.looksAsBefore, true)
    assert.ok(found.redOfTheChoices > 1_000, `${String(found.redOfTheChoices)} red pixels`)
    assert.equal(found.picked, 'Two')
    assert.equal(found.listStyleAfter, '"none"')

    // A session that the agent names is the one that it has, and the text that it types is left alone.
    assert.deepEqual(found.named, ['/form?named', '--session is a word'])

    // A login survives a clean close, a crash and a new server.
    assert.equal(found.closed, false)
    assert.equal(found.cookieAfterClose, 'login=rusk')
    assert.equal((found.afterCrash as { code: number }).code, 0)
    assert.equal(found.cookieAfterRestart, 'login=rusk')
  },
  180_000,
)

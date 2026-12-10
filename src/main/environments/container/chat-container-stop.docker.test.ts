// A chat's own container stopped and left stopped, for real
// (docs/design/container-chats.md, "A chat's own container"): the stop script
// stops only a container that carries BuildDog's label, says when there is
// none, and the check for work that would be lost starts a stopped container
// and stops it again, so asking never wakes a resting chat's container. Once
// it is started again, the server that it ran before is not taken for alive,
// though its lock outlives the stop and a new process has its id.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers, on an image that
// is already there (`STUDIO_TEST_DOCKER_IMAGE`, else node:22-bookworm-slim):
// nothing is pulled or built.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { afterAll, test } from 'vitest'

import { CONTAINER_LABEL } from '../../../shared/containers'
import { buildConnectScript, parseProbe } from '../ssh/ssh-connect-script'
import { parseUnpushed, stopContainerScript, unpushedScript } from './container-scripts'

const BASE = process.env.STUDIO_TEST_DOCKER_IMAGE || 'node:22-bookworm-slim'
const DOCKER_TESTS =
  process.env.STUDIO_TEST_DOCKER === '1' &&
  spawnSync('docker', ['info']).status === 0 &&
  spawnSync('docker', ['image', 'inspect', BASE]).status === 0

const made: string[] = []
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 }).trim()
// What a script printed, whatever it exited with: a refusal exits non-zero and says why.
const bash = (script: string) => spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 120_000 }).stdout
const running = (name: string) => docker('inspect', '-f', '{{.State.Running}}', name) === 'true'

function run(labelled: boolean): string {
  const name = `sprintengine-${randomBytes(8).toString('hex')}`
  made.push(name)
  docker(
    'run',
    '-d',
    '--name',
    name,
    ...(labelled ? ['--label', `${CONTAINER_LABEL}=1`] : []),
    BASE,
    'sleep',
    'infinity',
  )
  return name
}

afterAll(() => {
  for (const name of made) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
})

test.skipIf(!DOCKER_TESTS)(
  "a chat's container is stopped, stays stopped through the lost-work check, and only BuildDog's is",
  () => {
    const ours = run(true)
    assert.equal(running(ours), true)
    assert.match(bash(stopContainerScript(ours)), /^@@stopped yes$/mu)
    assert.equal(running(ours), false)

    // The check for work that would be lost reads it from inside, then stops it again.
    const work = parseUnpushed(bash(unpushedScript(ours)))
    assert.deepEqual(work, { branches: [], dirty: [], detached: [], stashes: [] })
    assert.equal(running(ours), false)

    // A container without BuildDog's label is never stopped.
    const theirs = run(false)
    assert.match(bash(stopContainerScript(theirs)), /^@@stopped not-ours$/mu)
    assert.equal(running(theirs), true)

    // One that is gone says so.
    assert.match(bash(stopContainerScript(`sprintengine-${randomBytes(8).toString('hex')}`)), /^@@stopped absent$/mu)
  },
  180_000,
)

test.skipIf(!DOCKER_TESTS)(
  'a container started again does not take the server it ran before for alive',
  () => {
    const name = run(true)
    // The lock that a server leaves in the home: process 1 here, and when process 1 started.
    const lockDir = '$HOME/.local/share/sprintengine-studio/data/run'
    docker(
      'exec',
      name,
      'sh',
      '-c',
      `mkdir -p "${lockDir}" && boot="$(sed 's/.*) //' /proc/1/stat | cut -d' ' -f20)" && printf '{"role":"server","pid":1,"hostname":"%s","startedAt":"","boot":"%s"}' "$(hostname)" "$boot" > "${lockDir}/studio.lock"`,
    )
    const probe = () => {
      const script = buildConnectScript({
        appVersion: '0.0.0',
        serverDigest: '0'.repeat(64),
        stageId: 'r1',
        installDir: null,
        dataName: 'data',
        channel: 'latest',
      })
      // Its stdin ends after the script, so it stops at the decision it never gets.
      const out = spawnSync('docker', ['exec', '-i', name, 'sh', '-s'], { input: script, encoding: 'utf8' }).stdout
      const parsed = parseProbe(out.split('\n'))
      assert.ok(parsed)
      return parsed.lock
    }
    assert.equal(probe().alive, true, 'the same start of the container: process 1 is the one that the lock names')
    docker('stop', '-t', '1', name)
    docker('start', name)
    const after = probe()
    assert.equal(after.pid, 1)
    assert.equal(after.alive, false, 'process 1 is a new process, and the server that the lock names is gone')
  },
  180_000,
)

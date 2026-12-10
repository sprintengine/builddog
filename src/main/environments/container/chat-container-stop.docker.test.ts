// A chat's own container stopped and left stopped, for real
// (docs/design/container-chats.md, "A chat's own container"): the stop script
// stops only a container that carries BuildDog's label, says when there is
// none, and the check for work that would be lost starts a stopped container
// and stops it again, so asking never wakes a resting chat's container.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers, on an image that
// is already there (`STUDIO_TEST_DOCKER_IMAGE`, else node:22-bookworm-slim):
// nothing is pulled or built.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { afterAll, test } from 'vitest'

import { CONTAINER_LABEL } from '../../../shared/containers'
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

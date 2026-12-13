import assert from 'node:assert/strict'
import { test } from 'vitest'

import { openLearnedSshPlace, type LearnedSshMachines } from './learned-ssh'
import type { SshEnvironments } from './ssh-environments'

// A learned SSH machine, opened with this computer's own ssh: what is kept,
// what is taken away again, and the words a screen shows when it does not open.

// The SSH machines that this computer keeps are what a screen passes in.
const fits: (machines: SshEnvironments) => LearnedSshMachines = (machines) => machines
void fits

const PLACE = { id: 'env-box', name: 'build-box', ssh: 'dev@build-box' }

function machines(
  options: {
    saved?: Array<{ id: string; destination: string; environmentId: string | null }>
    answersAs?: string | null
    connects?: boolean
  } = {},
) {
  const saved = [...(options.saved ?? [])]
  const forgotten: string[] = []
  const added: string[] = []
  const fake: LearnedSshMachines = {
    list: () => saved,
    get: (id) => saved.find((entry) => entry.id === id) ?? null,
    add: async ({ destination }) => {
      added.push(destination)
      saved.push({ id: 'new', destination, environmentId: null })
      return { ok: true, id: 'new' }
    },
    connect: async (id) => {
      if (options.connects === false) return { ok: false, message: 'Permission denied (publickey).' }
      const entry = saved.find((each) => each.id === id)!
      entry.environmentId = options.answersAs === undefined ? PLACE.id : options.answersAs
      return { ok: true }
    },
    forget: async (id) => {
      forgotten.push(id)
      saved.splice(
        saved.findIndex((entry) => entry.id === id),
        1,
      )
      return { ok: true }
    },
  }
  return { fake, saved, forgotten, added }
}

test('a learned SSH machine that opens with this computer’s ssh is kept, and its route is answered', async () => {
  const m = machines()
  const outcome = await openLearnedSshPlace({ place: PLACE, machines: m.fake, on: true })
  assert.deepEqual(outcome, { ok: true, route: { kind: 'ssh', machine: 'new' } })
  assert.deepEqual(m.added, ['dev@build-box'])
})

test('one that this computer already keeps is opened as it is, never added twice', async () => {
  const m = machines({ saved: [{ id: 'kept', destination: 'other-alias', environmentId: PLACE.id }] })
  const outcome = await openLearnedSshPlace({ place: PLACE, machines: m.fake, on: true })
  assert.deepEqual(outcome, { ok: true, route: { kind: 'ssh', machine: 'kept' } })
  assert.deepEqual(m.added, [])
})

test('one that does not open, or answers as another server, is taken away again with the reason in words', async () => {
  const refused = machines({ connects: false })
  const outcome = await openLearnedSshPlace({ place: PLACE, machines: refused.fake, on: true })
  assert.equal(outcome.ok, false)
  assert.match(!outcome.ok ? outcome.reason : '', /Permission denied/u)
  assert.deepEqual(refused.forgotten, ['new'])

  const other = machines({ answersAs: 'env-other' })
  const answered = await openLearnedSshPlace({ place: PLACE, machines: other.fake, on: true })
  assert.equal(answered.ok, false)
  assert.deepEqual(other.forgotten, ['new'])

  // One that was kept before is left kept.
  const kept = machines({ saved: [{ id: 'kept', destination: 'dev@build-box', environmentId: null }], connects: false })
  await openLearnedSshPlace({ place: PLACE, machines: kept.fake, on: true })
  assert.deepEqual(kept.forgotten, [])
})

test('while SSH machines are off nothing is tried, and a destination that ssh could misread is refused', async () => {
  const off = machines()
  const outcome = await openLearnedSshPlace({ place: PLACE, machines: off.fake, on: false })
  assert.equal(outcome.ok, false)
  assert.deepEqual(off.added, [])
  assert.equal((await openLearnedSshPlace({ place: PLACE, machines: null, on: true })).ok, false)
  const misread = await openLearnedSshPlace({
    place: { ...PLACE, ssh: '-oProxyCommand=x' },
    machines: off.fake,
    on: true,
  })
  assert.equal(misread.ok, false)
  assert.deepEqual(off.added, [])
})

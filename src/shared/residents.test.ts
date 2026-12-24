import assert from 'node:assert/strict'
import { test } from 'vitest'

import dog from '../../resources/brand/mascot/dog.json'
import type { ManagedPolicy } from './policy/policy-schema'
import { RESIDENT_CHOICES, randomResidentLook, residentFace } from './resident-drawing'
import {
  RESIDENT_FIRST_LOOK,
  applyResidentsSettingsPatch,
  normalizeResidentsSettings,
  normalizeResidentsSettingsPatch,
  residentInstruction,
  residentPainting,
  residentsAvailability,
  residentsBrowserAllowed,
  residentsWorkWithChats,
} from './residents'

const policy = (limits: ManagedPolicy['limits']) => ({ version: 1, limits }) as ManagedPolicy
const on = { enabled: true, model: null, workWithChats: null }

test('they are off until they are turned on, and a policy against them or against containers wins', () => {
  assert.equal(residentsAvailability(null, undefined), 'off')
  assert.equal(residentsAvailability(null, { enabled: null, model: null, workWithChats: null }), 'off')
  assert.equal(residentsAvailability(null, on), 'on')
  assert.equal(residentsAvailability(policy({ longLivedAgents: { enabled: false } }), on), 'policy')
  assert.equal(residentsAvailability(policy({ containers: { enabled: false } }), on), 'policy')
  assert.equal(residentsAvailability(policy({ browser: { enabled: false } }), on), 'on')
  assert.equal(residentsBrowserAllowed(policy({ browser: { enabled: false } })), false)
  assert.equal(residentsBrowserAllowed(null), true)
})

test('a settings patch keeps what it does not name, and drops what is not a setting', () => {
  assert.equal(normalizeResidentsSettingsPatch({ enabled: 'yes', model: { cli: '' } }), null)
  assert.equal(normalizeResidentsSettings('nonsense'), undefined)
  const chosen = applyResidentsSettingsPatch(undefined, { model: { cli: 'codex', model: '' } })
  assert.deepEqual(applyResidentsSettingsPatch(chosen, { enabled: true }), {
    enabled: true,
    model: { cli: 'codex', model: '' },
    workWithChats: null,
  })
})

test('working with the person’s other chats is off until they turn it on, and a policy against it wins', () => {
  assert.equal(residentsWorkWithChats(null, undefined), 'off')
  assert.equal(residentsWorkWithChats(null, on), 'off')
  assert.equal(residentsWorkWithChats(null, { ...on, workWithChats: true }), 'on')
  const forbidden = policy({ longLivedAgents: { workWithChats: false } })
  assert.equal(residentsWorkWithChats(forbidden, { ...on, workWithChats: true }), 'policy')
  assert.equal(residentsAvailability(forbidden, on), 'on')
})

test('the first look is Dog himself, drawn from the same blocks', () => {
  const face = residentFace(RESIDENT_FIRST_LOOK)
  const paths = [...face.head, ...face.front].map(({ part, shapes }) => [part, shapes[0]?.path])
  assert.deepEqual(paths, [
    ['earBack', dog.blocks.earBack],
    ['earFront', dog.blocks.earFront],
    ['head', dog.blocks.head],
    ['eyes', dog.eyes.open.path],
    ['jaw', dog.blocks.jaw],
    ['nose', dog.blocks.nose],
  ])
})

test('ears that hang lie over the head, and one coat colour still tells them apart', () => {
  const face = residentFace({ ...RESIDENT_FIRST_LOOK, ears: 'floppy' })
  assert.deepEqual(
    face.head.map((layer) => layer.part),
    ['head', 'earBack', 'earFront', 'eyes'],
  )
  assert.notEqual(face.head[0]!.shapes[0]!.colour, face.head[1]!.shapes[0]!.colour)
})

test('a part or a painting that this build does not have is drawn as the first of its kind', () => {
  assert.deepEqual(
    residentFace({ colour: 'later', ears: 'later', head: 'constructor', eyes: 'later', snout: 'later' }),
    residentFace(RESIDENT_FIRST_LOOK),
  )
  assert.equal(residentPainting('later'), 'dusk')
  assert.equal(residentPainting('night'), 'night')
})

test('a face picked by chance is always made of parts that exist', () => {
  for (const value of [0, 0.5, 0.999]) {
    const look = randomResidentLook(() => value)
    for (const key of ['colour', 'ears', 'head', 'eyes', 'snout'] as const)
      assert.ok(RESIDENT_CHOICES[key].includes(look[key]))
  }
})

test('its instructions carry its name, job and notes, and speak of a browser only where it has one', () => {
  const input = {
    name: 'Biscuit',
    job: 'Watch the invoices.',
    folder: '/home/node/agents/a1',
    notesPath: '/home/node/agents/a1/notes.md',
    notes: 'Invoices come on Mondays.',
    browser: true,
  }
  const text = residentInstruction(input)
  for (const part of [
    'Biscuit',
    input.job,
    input.folder,
    input.notesPath,
    input.notes,
    'computer.ask_for_help',
    'your session is already set',
  ])
    assert.ok(text.includes(part), part)
  assert.ok(!residentInstruction({ ...input, browser: false }).includes('agent-browser'))
})

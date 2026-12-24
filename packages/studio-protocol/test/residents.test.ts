import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseStudioMethodParams, parseStudioTopicParams } from '../src/methods'
import { COMPUTER_INPUT_MAX_EVENTS, parseComputerInput } from '../src/resident-computer'

const look = { colour: 'orange', ears: 'pointed', head: 'classic', eyes: 'block', snout: 'classic' }

test('making one needs a name, a whole look and a painting', () => {
  const draft = { commandId: 'c1', name: ' Biscuit ', look: { ...look, junk: 1 }, painting: 'dusk', job: ' ' }
  assert.deepEqual(parseStudioMethodParams('residents.create', draft), {
    ok: true,
    params: { commandId: 'c1', name: 'Biscuit', look, painting: 'dusk' },
  })
  for (const wrong of [{ name: '  ' }, { name: 'x'.repeat(41) }, { look: { colour: 'orange' } }, { painting: '../x' }])
    assert.equal(parseStudioMethodParams('residents.create', { ...draft, ...wrong }).ok, false)
})

test('a routine needs a title, what to do and a schedule', () => {
  const routine = {
    commandId: 'c1',
    residentId: 'a1',
    title: 'Morning check',
    prompt: 'Look at the invoices.',
    schedule: { cron: '0 9 * * 1-5', timezone: 'Europe/Dublin' },
  }
  assert.deepEqual(parseStudioMethodParams('residents.routine.save', routine), { ok: true, params: routine })
  assert.equal(parseStudioMethodParams('residents.routine.save', { ...routine, schedule: {} }).ok, false)
})

test('a key is named, and a refusal never repeats its value', () => {
  const save = { commandId: 'c1', id: 'a1', name: 'shop', value: 'sk-0123456789' }
  assert.deepEqual(parseStudioMethodParams('residents.key.save', save), { ok: true, params: save })
  for (const wrong of [{ name: '../x' }, { id: '' }, { value: 'sk-0123456789'.repeat(2_000) }]) {
    const refused = parseStudioMethodParams('residents.key.save', { ...save, ...wrong })
    assert.equal(refused.ok, false)
    assert.ok(!JSON.stringify(refused).includes('sk-0123456789'))
  }
  assert.equal(parseStudioMethodParams('residents.key.forget', { commandId: 'c1', id: 'a1' }).ok, false)
})

test('a chat that a resident may write to is named by its whole address', () => {
  const chat = '11111111-2222-3333-4444-555555555555:c1'
  assert.equal(parseStudioMethodParams('residents.chat.allow', { commandId: 'c1', id: 'a1', chat }).ok, true)
  assert.equal(parseStudioMethodParams('residents.chat.allow', { commandId: 'c1', id: 'a1', chat: 'c1' }).ok, false)
  assert.equal(parseStudioMethodParams('residents.chat.forbid', { commandId: 'c1', chat }).ok, false)
})

test('a resident is a folder in the container, so its id cannot name another place', () => {
  const chat = { commandId: 'c1', id: 'a1', name: 'Biscuit' }
  assert.equal(parseStudioMethodParams('resident.chat', chat).ok, true)
  for (const id of ['../b', 'a/b', '', '.ssh'])
    assert.equal(parseStudioMethodParams('resident.chat', { ...chat, id }).ok, false)
})

test('the browser is sent to the web alone', () => {
  const to = (value: unknown) => parseStudioMethodParams('computer.navigate', { resident: 'a1', to: value }).ok
  assert.equal(to({ url: 'https://example.com/a' }), true)
  assert.equal(to({ go: 'back' }), true)
  for (const url of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'example.com'])
    assert.equal(to({ url }), false, url)
})

test('input is read event by event, and a refusal never repeats what was typed', () => {
  assert.deepEqual(parseComputerInput({ kind: 'pointer', type: 'down', x: 1, y: 2, button: 'left', junk: 1 }), {
    kind: 'pointer',
    type: 'down',
    x: 1,
    y: 2,
    button: 'left',
  })
  assert.equal(parseComputerInput({ kind: 'pointer', type: 'down', x: Number.NaN, y: 2 }), null)
  assert.equal(parseComputerInput({ kind: 'key', type: 'down', key: '' }), null)
  const refused = parseStudioMethodParams('computer.input', {
    resident: 'a1',
    events: [
      { kind: 'text', text: 'hunter2', type: 1 },
      { kind: 'secret', text: 'hunter2' },
    ],
  })
  assert.equal(refused.ok, false)
  assert.ok(!JSON.stringify(refused).includes('hunter2'))
  const many = Array.from({ length: COMPUTER_INPUT_MAX_EVENTS + 1 }, () => ({ kind: 'text', text: 'a' }))
  assert.equal(parseStudioMethodParams('computer.input', { resident: 'a1', events: many }).ok, false)
})

test('frames are asked for at a width that a screen has', () => {
  assert.equal(parseStudioTopicParams('computer.frames', { resident: 'a1', maxWidth: 800 }).ok, true)
  assert.equal(parseStudioTopicParams('computer.frames', { resident: 'a1', maxWidth: 1e6 }).ok, false)
})

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createRendererHost } from './renderer-host'

// A module opens only the surfaces it registered: another module's id, an
// unknown id, a disabled module and an unwired shell all answer false and
// open nothing.
function harness() {
  const kernel = createRendererHost()
  const opened: string[] = []
  const Component = () => null
  kernel.hostFor('acme.compass').registerGlobalSurface({ id: 'compass', Component })
  kernel.hostFor('acme.compass').registerModalSurface({ id: 'compass-picker', label: 'Pick', Component })
  kernel.hostFor('acme.other').registerGlobalSurface({ id: 'other-page', Component })
  return { kernel, opened, compass: kernel.hostFor('acme.compass') }
}

test('before the shell wires its opener, nothing opens', () => {
  const { compass } = harness()
  assert.equal(compass.openGlobalSurface('compass'), false)
})

test('a module opens its own global surface', () => {
  const { kernel, opened, compass } = harness()
  kernel.setSurfaceOpener((id) => opened.push(id))
  assert.equal(compass.openGlobalSurface('compass'), true)
  assert.equal(compass.openGlobalSurface(' compass '), true, 'a global id is looked up as it was stored, trimmed')
  assert.deepEqual(opened, ['compass', 'compass'])
})

test("another module's surface, an unknown id, or the wrong kind answers false", () => {
  const { kernel, opened, compass } = harness()
  kernel.setSurfaceOpener((id) => opened.push(id))
  assert.equal(compass.openGlobalSurface('other-page'), false)
  assert.equal(compass.openGlobalSurface('extensions-home'), false)
  assert.equal(compass.openGlobalSurface('compass-picker'), false)
  assert.equal(compass.openGlobalSurface(undefined as never), false)
  assert.deepEqual(opened, [])
})

test('a disabled module opens nothing', () => {
  const { kernel, opened, compass } = harness()
  kernel.setSurfaceOpener((id) => opened.push(id))
  let enabled = false
  kernel.setModuleEnablementResolver((moduleId) => moduleId !== 'acme.compass' || enabled)
  assert.equal(compass.openGlobalSurface('compass'), false)
  enabled = true
  assert.equal(compass.openGlobalSurface('compass'), true)
  assert.deepEqual(opened, ['compass'])
})

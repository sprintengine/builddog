// The testing kit holds a call into BuildDog to the work that makes it, as
// BuildDog does: an action runs as the viewer who acted, what it set going
// stays that viewer's work, and once the action has answered, a call from
// that work is refused. Work that no action set going runs as the person.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import { getModuleStorage } from '../src/index.js'
import { action, Button, definePanel, Stack } from '../src/surfaces/index.js'
import { createFakeMainHost, openSurface } from '../src/testing.js'

test("a call from an action's work after the action answered is refused, and one during it is held to the viewer", async () => {
  const fake = createFakeMainHost({
    manifest: {
      id: 'notes',
      permissions: ['storage:own'],
      contributes: { panels: [{ id: 'notes', title: 'Notes', ui: 'surface' }] },
    },
  } as never)
  const storage = getModuleStorage(fake.host)
  const later: Array<Promise<unknown>> = []
  const answered: unknown[] = []
  const panel = definePanel({
    id: 'notes',
    layout: Stack({
      children: [
        Button({ text: 'Save', onPress: action('note.save') }),
        Button({ text: 'Show', onPress: action('tab.show') }),
      ],
    }),
    actions: {
      'note.save': async () => {
        answered.push((await storage.set({ key: 'now', value: 1 })).ok)
        // Left running after the action answers, as a timer is.
        // Its refusal is caught where it is made, since it may come before the test waits for it.
        later.push(
          new Promise((done) => setTimeout(done, 5))
            .then(() => storage.set({ key: 'later', value: 2 }))
            .then(
              () => null,
              (error: unknown) => error,
            ),
        )
      },
    },
    viewActions: {
      'tab.show': async () => {
        answered.push(await storage.set({ key: 'mine', value: 3 }).catch((error: { code?: string }) => error.code))
      },
    },
  })
  fake.host.registerPanels([panel])

  const person = await openSurface(fake)
  await person.press({ role: 'button', text: 'Save' })
  assert.deepEqual(answered, [true])
  const refused = (await later[0]) as { code?: string; message?: string } | null
  assert.equal(refused?.code, 'invocation_ended')
  assert.equal(
    refused?.message,
    'Extension "local.notes" called BuildDog for a call that has already ended, so BuildDog refused it.',
  )
  assert.equal(fake.services.storage.peek('later'), undefined)
  // Work that no action set going runs as the person at the machine.
  assert.equal((await storage.set({ key: 'own', value: 4 })).ok, true)

  const laptop = await openSurface(fake, {
    invoker: { clientId: 'laptop-1', deviceName: 'Laptop', grants: ['extension:read'] },
  })
  await laptop.press({ role: 'button', text: 'Show' })
  assert.deepEqual(answered, [true, 'not_permitted'])
  assert.deepEqual(laptop.refusals, [])
  await person.close()
  await laptop.close()
})

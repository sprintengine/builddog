// @vitest-environment jsdom

import assert from 'node:assert/strict'
import { afterAll, beforeAll, test } from 'vitest'

import type { ExtensionMountContext } from '../../../../packages/extension-sdk/src/frame'
import { frameBootstrapScript } from './frame-bootstrap'

// A door that lists its navigation in the sidebar (`"sidebar": true`) has
// `studio.nav` in its frame: `set` and `select` are host calls that the window
// carries out, and the window's `nav.select`, `nav.create` and `nav.menu` are
// heard with `studio.on`. What the person did before the door listened (a row
// pressed while it was still loading) is heard by its first listener.
//
// The bootstrap's one import of the entry is pointed at the entry below, as
// frame-open-args.test.ts does.

type Door = { studio: ExtensionMountContext; heard: unknown[] }
const hooks = globalThis as unknown as { __entry?: () => Promise<unknown>; __door?: Door }

const entry = {
  mount(_root: HTMLElement, studio: ExtensionMountContext) {
    const heard: unknown[] = []
    studio.on('nav.select', (event) => heard.push(['select', event]))
    studio.on('nav.menu', (event) => heard.push(['menu', event]))
    hooks.__door = { studio, heard }
  },
}

// The host calls that the frame sent the window, answered at once.
const requests: Array<{ method: string; params: unknown }> = []
const answer = (event: MessageEvent) => {
  const message = event.data as { kind?: string; id?: number; method?: string; params?: unknown }
  if (message?.kind !== 'req' || message.method === 'log.write') return
  requests.push({ method: message.method!, params: message.params })
  window.dispatchEvent(
    new MessageEvent('message', { data: { se: 1, kind: 'res', id: message.id, result: { ok: true } }, source: window }),
  )
}

beforeAll(() => {
  hooks.__entry = async () => entry
  window.addEventListener('message', answer)
  const script = frameBootstrapScript({
    entryPath: 'src/door.ts',
    modules: [],
    token: 'se-module-none-',
    surface: { point: 'doors', id: 'boards' },
    nav: true,
    colorScheme: 'dark',
  })
  const body = script
    .slice(script.indexOf(';(function (C) {') + 1)
    .replace('import(urls[urls.length - 1]).then(', 'globalThis.__entry().then(')
  new Function(body)()
})

afterAll(() => {
  window.removeEventListener('message', answer)
  delete hooks.__entry
  delete hooks.__door
})

const fromWindow = (event: string, payload: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { data: { se: 1, kind: 'evt', event, payload }, source: window }))

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

async function until<T>(read: () => T | undefined): Promise<T> {
  for (let tries = 0; tries < 200; tries += 1) {
    const value = read()
    if (value !== undefined) return value
    await settle()
  }
  throw new Error('The door never mounted.')
}

test('a sidebar door sets its list, and hears its rows used, the early press included', async () => {
  // Pressed while the door was still loading.
  fromWindow('nav.select', { id: 'b1' })
  fromWindow('hello', { theme: { colorScheme: 'dark' } })
  const door = await until(() => hooks.__door)
  assert.ok(door.studio.nav)
  await door.studio.nav.set({ items: [{ id: 'b1', label: 'Roadmap' }], create: { label: 'New board' } })
  await door.studio.nav.select('b1')
  await door.studio.nav.select(null)
  assert.deepEqual(requests, [
    { method: 'nav.set', params: { items: [{ id: 'b1', label: 'Roadmap' }], create: { label: 'New board' } } },
    { method: 'nav.select', params: { id: 'b1' } },
    { method: 'nav.select', params: { id: null } },
  ])
  await settle()
  fromWindow('nav.menu', { id: 'b1', action: 'delete' })
  // Nobody listens for create: it is kept for a listener, and heard by none now.
  fromWindow('nav.create', {})
  assert.deepEqual(door.heard, [
    ['select', { id: 'b1' }],
    ['menu', { id: 'b1', action: 'delete' }],
  ])
  const created: unknown[] = []
  door.studio.on('nav.create', (event) => created.push(event))
  await settle()
  assert.deepEqual(created, [{}])
})

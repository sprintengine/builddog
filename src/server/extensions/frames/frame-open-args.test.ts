// @vitest-environment jsdom

import assert from 'node:assert/strict'
import { afterAll, beforeAll, test } from 'vitest'

import type { ExtensionMountContext } from '../../../../packages/extension-sdk/src/frame'
import { frameBootstrapScript } from './frame-bootstrap'

// A panel's frame reads what it was opened with on its first mount
// (`studio.surface.args`, from the window's `hello`), and hears a later one as
// `open`, after which `surface.args` is the new one.
//
// The test cannot import a module from inside a function it made, so the
// bootstrap's one import of the entry is pointed at the entry below.

type Panel = { studio: ExtensionMountContext; opened: unknown[] }
const hooks = globalThis as unknown as { __entry?: () => Promise<unknown>; __panel?: Panel }

const entry = {
  mount(_root: HTMLElement, studio: ExtensionMountContext) {
    const opened: unknown[] = []
    studio.on('open', (event) => opened.push(event))
    hooks.__panel = { studio, opened }
  },
}

beforeAll(() => {
  hooks.__entry = async () => entry
  const script = frameBootstrapScript({
    entryPath: 'src/panel.ts',
    modules: [],
    token: 'se-module-none-',
    surface: { point: 'panels', id: 'board' },
    colorScheme: 'dark',
  })
  const body = script
    .slice(script.indexOf(';(function (C) {') + 1)
    .replace('import(urls[urls.length - 1]).then(', 'globalThis.__entry().then(')
  assert.notEqual(body.indexOf('globalThis.__entry()'), -1)
  new Function(body)()
})

afterAll(() => {
  delete hooks.__entry
  delete hooks.__panel
})

// The window that drew the frame: here the frame is the top window, so its host is itself.
const fromWindow = (event: string, payload: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { data: { se: 1, kind: 'evt', event, payload }, source: window }))

async function until<T>(read: () => T | undefined): Promise<T> {
  for (let tries = 0; tries < 200; tries += 1) {
    const value = read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('The panel never mounted.')
}

test('a panel reads its argument on mount, and hears a later one as open', async () => {
  fromWindow('hello', { theme: { colorScheme: 'dark' }, workspaceId: 'ws-1', args: { card: 'c-7', tags: ['a'] } })
  const panel = await until(() => hooks.__panel)
  // A door's list in the sidebar is a sidebar door's alone.
  assert.equal(panel.studio.nav, undefined)
  assert.deepEqual(panel.studio.surface, {
    point: 'panels',
    id: 'board',
    workspaceId: 'ws-1',
    args: { card: 'c-7', tags: ['a'] },
  })
  // The argument is the panel's to read, not to change.
  const first = panel.studio.surface.args as { tags: string[] }
  assert.equal(Object.isFrozen(first), true)
  assert.equal(Object.isFrozen(first.tags), true)

  fromWindow('open', { args: { card: 'c-8' } })
  fromWindow('open', { args: { card: 'c-8' } })
  // An open with nothing to hand over is not heard.
  fromWindow('open', {})
  assert.deepEqual(panel.opened, [{ args: { card: 'c-8' } }, { args: { card: 'c-8' } }])
  assert.deepEqual(panel.studio.surface.args, { card: 'c-8' })
  assert.equal(panel.studio.surface.workspaceId, 'ws-1')
})

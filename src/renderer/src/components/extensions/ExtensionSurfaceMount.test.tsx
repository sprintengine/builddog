// @vitest-environment jsdom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import { registerExtensionSurface, retireExtensionSurfaces } from '../../modules/extension-surfaces'
import { createRendererHost } from '../../modules/renderer-host'
import { extensionsDouble, resetExtensionsDouble } from '../../studio/extensions.double'
import type { ExtensionFrameStudio } from '../../studio/extensionFrameStudio'
import { ExtensionSurfaceMount } from './ExtensionSurfaceMount'

vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))

// The chat of a pane, and the machine that a pane of a chat there reaches.
const paneChat: { environment: { route: string; name: string } | null; chatId: string } = {
  environment: null,
  chatId: 'w1',
}
vi.mock('../panels/agentChat/paneChat', () => ({ usePaneChat: () => paneChat }))
let machineStudio: ExtensionFrameStudio | null = null
let machineContributions: unknown = { extensions: [], failures: {} }
vi.mock('../../studio/extensionFrameStudio', async (original) => ({
  ...(await original<typeof import('../../studio/extensionFrameStudio')>()),
  holdMachineFrameStudio: () => ({
    ...machineStudio!,
    client: Promise.resolve({ request: async () => machineContributions }),
    release: () => undefined,
  }),
}))

// A surface's frame loads its document once. A second load is the frame
// leaving it (`location.href`, `location.replace`, a meta refresh): the window
// cannot see where it went, and the page there would inherit the bridge, so
// the surface is closed and the frame removed.

let root: Root | null = null
let container: HTMLElement | null = null
afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  retireExtensionSurfaces('local.leaver')
  resetExtensionsDouble()
})

async function mounted() {
  const host = createRendererHost().hostFor('local.leaver')
  registerExtensionSurface({
    key: 'local.leaver',
    point: 'doors',
    contribution: { id: 'deck', title: 'Deck', entry: 'dist/deck.js' },
    host,
  })
  const calls: string[] = []
  extensionsDouble.extensionFrame = async () => ({ hash: 'a'.repeat(64), html: '<!doctype html>' })
  extensionsDouble.extensionCall = async ({ method }) => {
    calls.push(method)
    return { ok: true, result: null }
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(<ExtensionSurfaceMount extensionKey="local.leaver" point="doors" id="deck" />)
  })
  await act(async () => undefined)
  return { calls, frame: () => container!.querySelector('iframe') }
}

const staged: Array<[string, string]> = []
afterEach(() => {
  delete (window as { api?: unknown }).api
  staged.length = 0
})
/** A desktop window: its shell stages the document and serves it from `studio-ext:`. */
function onDesktop() {
  ;(window as { api?: unknown }).api = {
    stageExtensionFrame: async (hash: string, html: string) => (staged.push([hash, html]), true),
  }
}

const ask = (source: Window | null, id: number, method = 'workspace.list') =>
  window.dispatchEvent(new MessageEvent('message', { source, data: { se: 1, kind: 'req', id, method, params: {} } }))

// The desktop shell refuses a frame's navigation before it starts
// (privileged-window-navigation.test.ts), and a browser tab's wrapper refuses
// it by its policy. Should a frame still leave its document, the window drops
// the bridge as it unloads (`leaving`), and at its second load at the latest.
test('a desktop frame that loads a second document is closed and loses its bridge', async () => {
  onDesktop()
  const { calls, frame } = await mounted()
  const first = frame()
  assert.ok(first, 'the frame is drawn')
  assert.equal(first.getAttribute('sandbox'), 'allow-scripts')
  assert.equal(first.getAttribute('src'), `studio-ext://frame/${'a'.repeat(64)}`)
  assert.equal(staged[0]?.[0], 'a'.repeat(64))
  await act(async () => void first.dispatchEvent(new Event('load')))
  assert.ok(frame(), 'its own document loading keeps it')

  // The page it navigated to loads, and asks for something through the bridge.
  const contentWindow = first.contentWindow
  await act(async () => void first.dispatchEvent(new Event('load')))
  assert.equal(frame(), null, 'the frame is gone')
  assert.match(container!.textContent ?? '', /It tried to open a different page here, so BuildDog closed it\./)
  ask(contentWindow, 1)
  await act(async () => undefined)
  assert.deepEqual(calls, [], 'nothing it asks reaches the Studio')
})

/** A browser tab: its `window.api` has every member, and the ones that a browser cannot do refuse. */
function inBrowserTab() {
  ;(window as { api?: unknown }).api = {
    clientCapabilities: ['terminals', 'previews', 'file-uploads'],
    stageExtensionFrame: () => Promise.reject(new Error('extension-frames:stage is not available in a browser.')),
  }
}

test('a browser tab draws the frame inside Studio’s wrapper, and drops it once it unloads', async () => {
  inBrowserTab()
  const { calls, frame } = await mounted()
  const outer = frame()!
  assert.match(outer.getAttribute('src') ?? '', /\/ext-frame-host\/a{64}$/)
  assert.equal(outer.getAttribute('sandbox'), null, 'the wrapper runs no script; the frame inside carries the sandbox')
  // The wrapper loads with the extension's frame inside it.
  const wrapper = outer.contentDocument!
  if (!wrapper.documentElement) wrapper.append(wrapper.createElement('html'))
  wrapper.documentElement.append(wrapper.createElement('iframe'))
  await act(async () => void outer.dispatchEvent(new Event('load')))
  const surface = outer.contentWindow!.frames[0] as Window
  ask(surface, 1)
  await act(async () => undefined)
  assert.deepEqual(calls, ['workspace.list'], 'the frame inside the wrapper is the one heard')
  ask(outer.contentWindow, 2)
  await act(async () => undefined)
  assert.deepEqual(calls, ['workspace.list'], 'the wrapper itself is not')

  // The bootstrap says its document is unloading: the bridge goes at once.
  window.dispatchEvent(new MessageEvent('message', { source: surface, data: { se: 1, kind: 'evt', event: 'leaving' } }))
  await act(async () => undefined)
  ask(surface, 3)
  await act(async () => undefined)
  assert.deepEqual(calls, ['workspace.list'])
  assert.equal(frame(), null)
  assert.match(container!.textContent ?? '', /It tried to open a different page here, so BuildDog closed it\./)
})

test('a frame drawn before its extension’s access grew is drawn again', async () => {
  onDesktop()
  const { frame } = await mounted()
  let built = 0
  extensionsDouble.extensionFrame = async () => ({ hash: (built++ ? 'c' : 'b').repeat(64), html: '<!doctype html>' })
  extensionsDouble.extensionCall = async () => ({
    ok: false,
    code: 'frame_outdated',
    message: 'drawn before it changed',
  })
  const first = frame()!
  ask(first.contentWindow, 1)
  await act(async () => undefined)
  await act(async () => undefined)
  assert.match(frame()?.getAttribute('src') ?? '', /studio-ext:\/\/frame\/b{64}$/, 'its document was built again')
})

test('a pane tab that holds a panel which draws its own page, on a BuildDog that draws no frames, says so', async () => {
  registerExtensionSurface({
    key: 'local.leaver',
    point: 'panels',
    contribution: { id: 'deck', title: 'Deck', entry: 'dist/deck.js' },
    host: createRendererHost().hostFor('local.leaver'),
    desktopOnly: true,
  })
  let asked = false
  extensionsDouble.extensionFrame = async () => ((asked = true), { hash: 'a'.repeat(64), html: '<!doctype html>' })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(<ExtensionSurfaceMount extensionKey="local.leaver" point="panels" id="deck" workspaceId="w1" />)
  })
  assert.equal(container.textContent, 'The BuildDog this window is connected to can’t show this kind of panel.')
  assert.equal(container.querySelector('iframe'), null)
  assert.equal(asked, false)
})

// A panel or a custom editor of an extension that a chat's machine runs, drawn
// in a desktop window: the window stages that machine's document in its shell,
// and the frame's calls, and the pushes it hears, go to that machine, naming
// the chat by its id there. This window's own Studio is asked nothing.
function machineOf() {
  let windowAsked = false
  extensionsDouble.extensionFrame = async () => ((windowAsked = true), { hash: 'a'.repeat(64), html: '' })
  extensionsDouble.extensionCall = async () => ((windowAsked = true), { ok: true, result: null })
  const asked: Array<{ method: string; params: unknown }> = []
  let push: ((event: { topic: string; payload: unknown }) => void) | null = null
  const studio: ExtensionFrameStudio = {
    frame: async () => ({ hash: 'd'.repeat(64), html: '<!doctype html><p>there</p>' }),
    call: async ({ method, params }) => (asked.push({ method, params }), { ok: true, result: null }),
    onEvents: (_moduleId, listener) => ((push = listener as never), () => (push = null)),
    onStudioEvents: () => () => undefined,
    onSettingsChanged: () => () => undefined,
    canWriteFiles: async () => true,
  }
  return { studio, asked, pushed: () => push, windowAsked: () => windowAsked }
}

/** The same extension installed here, its host's actions counted. */
function sameExtensionHere(ui?: 'surface') {
  const host = createRendererHost().hostFor('remote.bell')
  const used: string[] = []
  host.openChat = async () => (used.push('openChat'), { ok: true }) as never
  host.focusTab = () => (used.push('focusTab'), true)
  host.openGlobalSurface = () => (used.push('openGlobalSurface'), true)
  registerExtensionSurface({
    key: 'remote.bell',
    point: 'panels',
    contribution: { id: 'bell', title: 'Bell here', entry: 'dist/bell.js', ...(ui ? { ui } : {}) },
    host,
  })
  return used
}

afterEach(() => {
  retireExtensionSurfaces('remote.bell')
  paneChat.environment = null
  machineStudio = null
})

test('a frame of another machine’s extension is drawn here and calls that machine', async () => {
  onDesktop()
  const { studio, asked, pushed, windowAsked } = machineOf()
  let push: unknown = null
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <ExtensionSurfaceMount
        extensionKey="remote.bell"
        point="panels"
        id="bell"
        workspaceId="w1"
        machine={{ studio, title: 'Bell', chatId: 'ws-there' }}
      />,
    )
  })
  await act(async () => undefined)
  const frame = container.querySelector('iframe')!
  assert.equal(frame.getAttribute('src'), `studio-ext://frame/${'d'.repeat(64)}`)
  assert.equal(frame.getAttribute('title'), 'Bell')
  assert.deepEqual(staged, [['d'.repeat(64), '<!doctype html><p>there</p>']])
  ask(frame.contentWindow, 1, 'workspace.get')
  await act(async () => undefined)
  assert.deepEqual(
    asked.map((entry) => entry.method),
    ['workspace.get'],
  )
  push = pushed()
  assert.equal(typeof push, 'function', 'it hears that machine’s pushes')
  assert.equal(windowAsked(), false)
})

test('a panel in a pane whose chat is on another machine is that machine’s, though the same extension runs here', async () => {
  onDesktop()
  sameExtensionHere('surface')
  const machine = machineOf()
  machineStudio = machine.studio
  machineContributions = {
    extensions: [
      {
        id: 'remote.bell',
        extension: { contributes: { panels: [{ id: 'bell', title: 'Bell', entry: 'ui/bell.html' }] } },
      },
    ],
    failures: {},
  }
  paneChat.environment = { route: 'ssh:build-box', name: 'build-box' }
  paneChat.chatId = 'ws-there'
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <ExtensionSurfaceMount extensionKey="remote.bell" point="panels" id="bell" workspaceId="w1" remotePane />,
    )
  })
  await act(async () => undefined)
  await act(async () => undefined)
  const frame = container.querySelector('iframe')!
  assert.equal(frame.getAttribute('src'), `studio-ext://frame/${'d'.repeat(64)}`, 'the machine’s document')
  assert.equal(frame.getAttribute('title'), 'Bell')
  ask(frame.contentWindow, 1, 'workspace.get')
  await act(async () => undefined)
  assert.deepEqual(
    machine.asked.map((entry) => entry.method),
    ['workspace.get'],
  )
  assert.equal(machine.windowAsked(), false)
})

test('a frame of another machine’s extension uses nothing of the same extension here', async () => {
  onDesktop()
  const used = sameExtensionHere()
  const machine = machineOf()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <ExtensionSurfaceMount
        extensionKey="remote.bell"
        point="panels"
        id="bell"
        workspaceId="w1"
        machine={{ studio: machine.studio, title: 'Bell', chatId: 'ws-there' }}
      />,
    )
  })
  await act(async () => undefined)
  const frame = container.querySelector('iframe')!
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: { se: 1, kind: 'req', id: 1, method: 'chat.draft', params: { workspaceId: 'ws-there', prompt: 'hi' } },
    }),
  )
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: { se: 1, kind: 'req', id: 2, method: 'doors.open', params: { id: 'door' } },
    }),
  )
  await act(async () => undefined)
  await act(async () => undefined)
  assert.deepEqual(
    machine.asked.map((entry) => entry.method),
    ['chat.draft', 'doors.open'],
    'the machine admitted both',
  )
  assert.deepEqual(used, [], 'the host here did nothing')
})

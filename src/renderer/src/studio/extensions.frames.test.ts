// Whether this window draws extension frames: a frame that draws itself
// (`"ui": "html"`) is desktop-only, so only the desktop's own window, which
// stages a frame's document in its shell, on a Studio that offers
// `extension-frames`, answers yes.

import assert from 'node:assert/strict'

import { afterEach, test, vi } from 'vitest'

import { STUDIO_EXTENSION_FRAMES_CAPABILITY } from '../../../../packages/studio-protocol/src/public'

const supported = new Set<string>()
vi.mock('./windowStudioClient', async (original) => ({
  ...(await original<typeof import('./windowStudioClient')>()),
  windowStudioClient: async () => ({ supports: (capability: string) => supported.has(capability) }),
}))

const { extensionsApi } = await import('./extensions')
const { configureWindowStudio } = await import('./windowStudioClient')

const scope = globalThis as { window?: { api?: object } }

afterEach(() => {
  supported.clear()
  delete scope.window
})

test('the desktop’s own window draws frames', async () => {
  scope.window = { api: { stageExtensionFrame: async () => true } }
  supported.add(STUDIO_EXTENSION_FRAMES_CAPABILITY)
  assert.equal(await extensionsApi.drawsExtensionFrames(), true)
})

test('a browser tab, whose Studio is on another machine and which stages no frame, draws none', async () => {
  const api = {}
  configureWindowStudio(api, { anotherMachine: true })
  scope.window = { api }
  supported.add(STUDIO_EXTENSION_FRAMES_CAPABILITY)
  assert.equal(await extensionsApi.drawsExtensionFrames(), false)
})

test('a desktop window draws none from a Studio without extension-frames', async () => {
  scope.window = { api: { stageExtensionFrame: async () => true } }
  assert.equal(await extensionsApi.drawsExtensionFrames(), false)
})

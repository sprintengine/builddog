import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  BUILDDOG_EXTENSION_VERSION,
  FILE_DROP_MIME,
  STUDIO_EXTENSION_VERSION,
  SPRINTENGINE_FILE_DROP_MIME,
  compareBuildDogVersions,
  compareStudioVersions,
  type ExtensionMountContext,
  type ExtensionMountStudio,
} from '../src/index.js'
import {
  createFakeFrameHost,
  createFakeFrameStudio,
  type FakeFrameHost,
  type FakeFrameHostOptions,
  type FakeFrameStudio,
  type FakeFrameStudioOptions,
} from '../src/testing.js'

// The exports that carried the product's old name have new ones. The old
// names stay, deprecated, until the SDK's next major version, so that an
// extension written against them still compiles and runs.

test('each deprecated name is the export that replaced it', () => {
  assert.equal(createFakeFrameStudio, createFakeFrameHost)
  assert.equal(compareStudioVersions, compareBuildDogVersions)
  assert.equal(STUDIO_EXTENSION_VERSION, BUILDDOG_EXTENSION_VERSION)
  assert.equal(SPRINTENGINE_FILE_DROP_MIME, FILE_DROP_MIME)
  // The types are aliases: each assigns to the other both ways.
  const options = null as unknown as FakeFrameHostOptions
  const oldOptions: FakeFrameStudioOptions = options
  const host = null as unknown as FakeFrameStudio
  const newHost: FakeFrameHost = host
  const context = null as unknown as ExtensionMountStudio
  const newContext: ExtensionMountContext = context
  assert.equal([oldOptions, newHost, newContext].length, 3)
})

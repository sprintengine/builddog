// node --test scripts/release/electron-fuses.test.mjs  (npm run test:release)

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { afterPack, fusesFor } from './electron-fuses.mjs'

test('RunAsNode and NODE_OPTIONS stay on everywhere, the inspector is off and the app loads only from app.asar', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const fuses = fusesFor(platform)
    assert.equal(fuses.runAsNode, true, platform)
    assert.equal(fuses.enableNodeOptionsEnvironmentVariable, true, platform)
    assert.equal(fuses.enableNodeCliInspectArguments, false, platform)
    assert.equal(fuses.onlyLoadAppFromAsar, true, platform)
  }
})

test('the asar integrity check is on only for macOS, the one platform where it has been proved', () => {
  assert.equal(fusesFor('darwin').enableEmbeddedAsarIntegrityValidation, true)
  assert.equal(fusesFor('win32').enableEmbeddedAsarIntegrityValidation, false)
  assert.equal(fusesFor('linux').enableEmbeddedAsarIntegrityValidation, false)
})

test('the hook hands the platform’s fuses to electron-builder, which flips them before it signs', async () => {
  const calls = []
  const packager = {
    generateFuseConfig: async (fuses) => ({ generated: fuses }),
    addElectronFuses: async (context, config) => calls.push({ context, config }),
  }
  const context = { electronPlatformName: 'win32', packager }
  await afterPack(context)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].context, context)
  assert.deepEqual(calls[0].config, { generated: fusesFor('win32') })
})

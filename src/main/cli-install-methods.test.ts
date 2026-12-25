import assert from 'node:assert/strict'
import { join } from 'node:path'
import { afterAll, beforeAll, test, vi } from 'vitest'

import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'

// The app's own npm, on a machine whose PATH has none: a shell finds it only
// when it is started with the app's shim directory on PATH.
const SHIM_DIR = '/opt/builddog-shims'
vi.mock('./managed-runtime', async (original) => ({
  ...(await original<typeof import('./managed-runtime')>()),
  ensureManagedRuntimeShims: () => ({ shimDir: SHIM_DIR, prefixBinDir: '/opt/builddog-node/bin' }),
}))
vi.mock('./process-run', async (original) => ({
  ...(await original<typeof import('./process-run')>()),
  runSpawnDescriptor: async (_: unknown, options: { env?: NodeJS.ProcessEnv }) => ({
    code: options.env?.PATH?.includes(SHIM_DIR) ? 0 : 3,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnFailed: false,
  }),
}))

const { cliInstallMethods } = await import('./cli-runtime-install')

beforeAll(() => {
  __resetPluginRegistryForTest()
  const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
  __setPluginRegistryForTest(registry, registry.loadSync())
})

afterAll(() => __resetPluginRegistryForTest())

test.skipIf(process.platform === 'win32')(
  'an npm install method is available to a person with no Node, through the npm that the app brings',
  async () => {
    const npm = (await cliInstallMethods('codex')).find((method) => method.commandPreview.includes('npm'))
    assert.deepEqual([npm?.available, npm?.unavailableReason], [true, null])
  },
)

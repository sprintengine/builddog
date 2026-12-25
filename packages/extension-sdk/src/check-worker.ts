// `builddog-extension check`'s child: loads an extension's worker the way
// Studio's worker process does (TypeScript as written, source-hooks.ts),
// activates it against the SDK's fake host with the manifest's permissions,
// and prints one JSON line: what it registered, or where it failed. It runs
// the extension's code on this machine, outside Studio: only on code you trust.
//
//   node check-worker.js <extension-dir> <main> <extension.json path>

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

import { activateOf, collectConsole, finish } from './check-child.js'
import { installTypeScriptHooks, placeInFolder } from './source-hooks.js'
import { ownSdkPackages } from './own-sdk.js'
import { createFakeMainHost, type FakeExtensionManifest } from './testing.js'
import { errorMessage } from './values.js'

const [root = '', main = '', manifestPath = ''] = process.argv.slice(2)

async function run(): Promise<void> {
  installTypeScriptHooks(root, { fallbackPackages: ownSdkPackages() })
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as FakeExtensionManifest
  const fake = createFakeMainHost({ manifest, moduleRoot: root })
  const logs = collectConsole()
  try {
    const entry = createRequire(resolve(root, main))(resolve(root, main)) as Record<string, unknown>
    await activateOf(entry, main)(fake.host)
    // Registrations a worker makes while it starts settle on the next turns.
    await new Promise((settle) => setTimeout(settle, 50))
    finish({
      ok: true,
      methods: fake.methods.declared(),
      tools: fake.tools.list().map((tool) => tool.name),
      hooks: fake.hooks.registered(),
      logs,
    })
  } catch (error) {
    const place = placeInFolder(error, root)
    finish({
      ok: false,
      error: `${place ? `${place} ` : ''}${errorMessage(error)}`,
      logs,
    })
  }
}

void run()

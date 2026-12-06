import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import { startWorkerHarness, type WorkerHarness } from '../../../../tests/extension-workers'

// A worker whose extension does not carry the SDK loads the copy the app lends
// it, under the SDK's name (@builddog/extension-sdk) and under the name it had
// before BuildDog (@sprintengine/extension-sdk), which installed extensions
// still import. A stand-in package takes the SDK's place, so the test reads
// which copy answered without building the SDK.

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

function lentSdk(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lent-sdk-')))
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: '@builddog/extension-sdk',
      main: './dist/index.js',
      exports: { '.': './dist/index.js', './testing': './dist/testing.js' },
    }),
  )
  writeFileSync(join(root, 'dist', 'index.js'), "exports.copy = 'lent'\n")
  writeFileSync(join(root, 'dist', 'testing.js'), "exports.copy = 'lent testing'\n")
  return root
}

const importing = (name: string) => `const sdk = require('${name}')
const testing = require('${name}/testing')
exports.activate = (studio) => studio.registerMethods({
  which: { access: 'read', params: (v) => ({ ok: true, params: v }), handler: () => ({ ok: true, result: [sdk.copy, testing.copy] }) },
})\n`

async function which(id: string): Promise<unknown> {
  const answer = await harness!.load.kernel.callModuleMethod({
    moduleId: `local.${id}`,
    method: 'which',
    access: 'read',
    params: {},
    clientId: 'test',
    invoker: ownerInvoker(),
  })
  assert.ok(answer.ok && answer.answer.ok, JSON.stringify(answer))
  return answer.answer.result
}

test('a worker loads the lent SDK under its BuildDog name and under its old name', async () => {
  harness = startWorkerHarness(
    [
      { id: 'new-name', main: importing('@builddog/extension-sdk') },
      { id: 'old-name', main: importing('@sprintengine/extension-sdk') },
    ],
    { sdkRoot: lentSdk() },
  )
  assert.deepEqual(await which('new-name'), ['lent', 'lent testing'])
  assert.deepEqual(await which('old-name'), ['lent', 'lent testing'])
})

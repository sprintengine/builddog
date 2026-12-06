import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { build, type Plugin } from 'esbuild'
import { afterAll, beforeAll, test } from 'vitest'

import { EXTENSION_MANIFEST_SINCE } from '../src/extension-manifest.js'

// `check` and `test` run an extension's code with this SDK lent to it under
// both of its names, as BuildDog's worker is: a worker that imports
// `@sprintengine/extension-sdk` or `@builddog/extension-sdk`, and has neither
// installed, still loads. The CLI is built into the layout the package ships
// in, its package.json above dist/, because the lent copy is that folder.

const SOURCE = join(process.cwd(), 'packages/extension-sdk')
let workDir = ''
let cli = ''

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'cli-sdk-names-'))
  const sdk = join(workDir, 'sdk')
  mkdirSync(sdk, { recursive: true })
  copyFileSync(join(SOURCE, 'package.json'), join(sdk, 'package.json'))
  const ownRuntime: Plugin = {
    name: 'components-runtime',
    setup(on) {
      on.onResolve({ filter: /^\.\/components\/index\.js$/ }, () => ({ path: './components/index.js', external: true }))
    },
  }
  for (const entry of [
    'cli',
    'check-worker',
    'check-panel',
    'test-register',
    'index',
    'testing',
    'source-modules',
    'components/index',
  ])
    await build({
      entryPoints: [join(SOURCE, 'src', `${entry}.ts`)],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: join(sdk, 'dist', `${entry}.js`),
      external: ['react', 'react-dom', 'react-dom/*'],
      ...(entry === 'components/index' ? {} : { plugins: [ownRuntime] }),
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
      logLevel: 'silent',
    })
  cli = join(sdk, 'dist', 'cli.js')
}, 60_000)

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

function extensionImporting(name: string, id: string): string {
  const dir = join(workDir, id)
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(
    join(dir, 'extension.json'),
    JSON.stringify({
      manifestVersion: 1,
      id,
      version: '1.0.0',
      engines: { studio: `>=${EXTENSION_MANIFEST_SINCE}` },
      tier: 'worker',
      name: id,
      permissions: [],
      main: 'src/main.ts',
      contributes: { panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }] },
    }),
  )
  writeFileSync(
    join(dir, 'src', 'main.ts'),
    `import { EXTENSION_MANIFEST_SINCE } from '${name}'\nexport default function activate(studio: any): void {\n  studio.registerMethods({ since: { access: 'read', params: (p: unknown) => ({ ok: true, params: p }), handler: async () => ({ ok: true, result: EXTENSION_MANIFEST_SINCE }) } })\n}\n`,
  )
  writeFileSync(
    join(dir, 'src', 'panel.ts'),
    "export function mount(root: HTMLElement): void {\n  root.textContent = 'p'\n}\n",
  )
  writeFileSync(
    join(dir, 'since.test.ts'),
    `import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { EXTENSION_MANIFEST_SINCE } from '${name}'\ntest('the SDK loads', () => assert.equal(typeof EXTENSION_MANIFEST_SINCE, 'string'))\n`,
  )
  return dir
}

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [cli, ...args, '--json'], {
    cwd: workDir,
    encoding: 'utf8',
    env: { ...process.env, SPRINTENGINE_USER_DATA_DIR: join(workDir, 'no-studio') },
  })
}

test('check and test load a worker that imports the SDK under either name and has neither installed', () => {
  for (const [name, id] of [
    ['@builddog/extension-sdk', 'imports-new-name'],
    ['@sprintengine/extension-sdk', 'imports-old-name'],
  ] as const) {
    const dir = extensionImporting(name, id)
    const checked = run(['check', dir])
    assert.equal(checked.status, 0, `${name}: ${checked.stdout}${checked.stderr}`)
    const tested = run(['test', dir])
    assert.equal(tested.status, 0, `${name}: ${tested.stdout}${tested.stderr}`)
  }
}, 60_000)

test('a lent copy does not serve the /source subpath, and the refusal says what to do', () => {
  const dir = extensionImporting('@sprintengine/extension-sdk/source', 'imports-source')
  const checked = run(['check', dir])
  assert.notEqual(checked.status, 0)
  assert.match(
    checked.stdout,
    /@sprintengine\/extension-sdk\/source is not served from a lent copy of the SDK, because it needs the SDK's own dependencies\. Add @sprintengine\/extension-sdk to the extension's dependencies/u,
  )
}, 60_000)

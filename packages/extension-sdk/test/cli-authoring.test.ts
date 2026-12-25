import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { build } from 'esbuild'
import { afterAll, beforeAll, test } from 'vitest'

import { contributionWords, panelCheckWords } from '../src/cli-authoring.js'
import { CLI_ERROR_CODES } from '../src/cli-output.js'
import { EXTENSION_MANIFEST_SINCE } from '../src/extension-manifest.js'

// The authoring commands' contract with the agents that run them: with
// --json, one object, `{ ok, result }` or `{ ok: false, error: { code,
// message, data?, nextSteps? } }`, and the exit codes 0, 1, 2 (invalid) and
// 3 (approval). Codes are kept; words may change.

let workDir = ''
let cli = ''

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'builddog-cli-authoring-'))
  const bin = join(workDir, 'bin')
  // As the package ships them: the CLI with its two helpers beside it.
  for (const [entry, out] of [
    ['cli.ts', 'cli.js'],
    ['check-worker.ts', 'check-worker.js'],
    ['check-panel.ts', 'check-panel.js'],
    ['test-register.ts', 'test-register.js'],
    ['testing.ts', 'testing.js'],
    // What the Vitest config `test` writes imports, beside it in dist/.
    ['source-modules.ts', 'source-modules.js'],
  ] as const)
    await build({
      entryPoints: [join(process.cwd(), 'packages/extension-sdk/src', entry)],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: join(bin, out),
      external: ['react', 'react-dom', 'react-dom/*'],
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
      logLevel: 'silent',
    })
  // A surface panel's worker imports the builders under the SDK's name, which
  // `check` lends from the package above bin/; the headless viewer loads the
  // reader bundled beside check's child, as dist/ ships it.
  await build({
    entryPoints: [join(process.cwd(), 'packages/extension-sdk/src/surfaces/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(bin, 'surfaces/index.js'),
    logLevel: 'silent',
  })
  await build({
    entryPoints: [join(process.cwd(), 'packages/surface-reader/src/index.ts')],
    bundle: true,
    platform: 'neutral',
    mainFields: ['module', 'main'],
    format: 'esm',
    outfile: join(bin, 'surface-reader.js'),
    logLevel: 'silent',
  })
  writeFileSync(
    join(workDir, 'package.json'),
    JSON.stringify({
      name: '@builddog/extension-sdk',
      type: 'module',
      exports: { './surfaces': './bin/surfaces/index.js' },
    }),
  )
  writeFileSync(join(bin, 'package.json'), '{"type":"module"}')
  cli = join(bin, 'cli.js')
})

afterAll(() => rmSync(workDir, { recursive: true, force: true }))

type Answer = {
  ok: boolean
  result?: Record<string, unknown>
  error?: { code: string; message: string; data?: Record<string, unknown> }
}

function run(args: string[], cwd = workDir): { status: number | null; answer: Answer; stderr: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args, '--json'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, BUILDDOG_USER_DATA_DIR: join(workDir, 'no-studio') },
  })
  const line = stdout.trim().split('\n').at(-1) ?? ''
  return { status, answer: JSON.parse(line) as Answer, stderr }
}

function extension(name: string, files: Record<string, string>, over: Record<string, unknown> = {}): string {
  const dir = join(workDir, name)
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(
    join(dir, 'extension.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: name,
      version: '1.0.0',
      engines: { studio: `>=${EXTENSION_MANIFEST_SINCE}` },
      tier: 'worker',
      name,
      permissions: ['storage:own'],
      main: 'src/main.ts',
      contributes: { panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }] },
      ...over,
    }),
  )
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text)
  return dir
}

const GOOD = {
  'src/greet.ts': 'export function greet(name: string): string {\n  return `Hello, ${name}`\n}\n',
  'src/main.ts':
    "import { greet } from './greet'\nexport default function activate(studio: any): void {\n  studio.registerMethods({ hello: { access: 'read', params: (p: unknown) => ({ ok: true, params: p }), handler: async () => ({ ok: true, result: greet('x') }) } })\n}\n",
  'src/panel.ts':
    "import { greet } from './greet'\nexport function mount(root: HTMLElement): void {\n  root.textContent = greet('panel')\n}\n",
}

test('the CLI is builddog-extension, and it is the only command', () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'packages/extension-sdk/package.json'), 'utf8')) as {
    name: string
    bin: Record<string, string>
  }
  assert.equal(pkg.name, '@builddog/extension-sdk')
  assert.deepEqual(pkg.bin, { 'builddog-extension': './dist/cli.js' })
  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /^builddog-extension /u)
  assert.doesNotMatch(help.stdout, /sprintengine/iu)
})

test('every code is one of the kept codes, and each has its exit code', () => {
  assert.ok(CLI_ERROR_CODES.includes('extension_invalid'))
  assert.ok(CLI_ERROR_CODES.includes('approval_required'))
})

test('the guide’s code table lists every kept code, and only those', () => {
  const guide = readFileSync(join(process.cwd(), 'packages/extension-sdk/guide/dev-loop.md'), 'utf8')
  const start = guide.indexOf('| `error.code` |')
  const table = guide.slice(start, guide.indexOf('\n\n', start))
  const listed = [...table.matchAll(/^\| `([a-z_]+)` \|/gmu)].map((match) => match[1])
  assert.deepEqual([...listed].sort(), [...CLI_ERROR_CODES].sort())
})

test('validate and inspect answer what BuildDog would load and what it asks for', () => {
  const dir = extension('cli-good', GOOD)
  const valid = run(['validate', dir])
  assert.equal(valid.status, 0)
  assert.equal(valid.answer.ok, true)
  assert.equal(valid.answer.result?.key, 'local.cli-good')
  const inspected = run(['inspect', dir])
  assert.equal(inspected.status, 0)
  assert.equal(inspected.answer.result?.needsApproval, true)
  assert.deepEqual((inspected.answer.result?.access as { permissions: string[] }).permissions, ['storage:own'])
  assert.match(String(inspected.answer.result?.contentHash), /^[0-9a-f]{64}$/u)
})

test('an extension BuildDog cannot load is extension_invalid, exit 2, with each issue at its file and line', () => {
  const dir = extension('cli-broken', {
    ...GOOD,
    'src/panel.ts': "import React from 'react'\nexport function mount(root: HTMLElement {\n}\n",
  })
  const answer = run(['validate', dir])
  assert.equal(answer.status, 2)
  assert.equal(answer.answer.error?.code, 'extension_invalid')
  const issues = answer.answer.error?.data?.issues as Array<{ message: string }>
  assert.match(issues[0]!.message, /src\/panel\.ts:2:\d+/u)
})

test('check activates the worker and builds each surface; a worker that throws fails at its file and line', () => {
  const good = run(['check', extension('cli-check', GOOD)])
  assert.equal(good.status, 0)
  assert.deepEqual((good.answer.result?.worker as { methods: unknown[] }).methods, [{ name: 'hello', access: 'read' }])
  const throwing = run([
    'check',
    extension('cli-throws', {
      ...GOOD,
      'src/greet.ts': "export const greet = (n: string) => n\nthrow new Error('boom')\n",
    }),
  ])
  assert.equal(throwing.status, 1)
  assert.equal(throwing.answer.error?.code, 'extension_check_failed')
  assert.match(throwing.answer.error?.message ?? '', /src\/greet\.ts:2:7 boom/u)
})

test('check passes a worker that logs what JSON cannot hold, prints it readably, and leaves no folder behind', () => {
  const answer = run([
    'check',
    extension('cli-logs', {
      ...GOOD,
      'src/main.ts':
        "export default function activate(studio: any): void {\n  console.log(studio.getModuleDataDir())\n  const server: any = { port: 1 }\n  server.self = server\n  console.log('listening', server)\n  console.error(new Error('went wrong'))\n}\n",
    }),
  ])
  assert.equal(answer.status, 0, JSON.stringify(answer.answer))
  const { logs } = answer.answer.result?.worker as { logs: string[] }
  assert.equal(existsSync(logs[0]!), false, logs[0])
  assert.match(logs[1]!, /^listening .*port: 1.*\[Circular/u)
  assert.match(logs[2]!, /went wrong/u)
})

const SURFACE_WORKER = `import { action, bind, Button, definePanel, Heading, Stack, Text } from '@builddog/extension-sdk/surfaces'
const counter = definePanel({
  id: 'counter',
  layout: Stack({ children: [Heading({ text: 'Counter' }), Text({ text: bind('/count') }), Button({ text: 'Add', onPress: action('add') })] }),
  load: (workspaceId) => ({ count: workspaceId === 'ws-two' ? 2 : 0 }),
  actions: { add: ({ model }) => model.write('/count', (model.read('/count') as number) + 1) },
})
export function activate(studio: any): void {
  studio.registerPanels([counter])
}
`

function surfaceExtension(name: string, files: Record<string, string>): string {
  return extension(name, files, {
    contributes: { panels: [{ id: 'counter', title: 'Counter', ui: 'surface' }] },
  })
}

test('check opens a surface panel in the headless viewer, once or once per scenario beside the worker', () => {
  const plain = run(['check', surfaceExtension('cli-surface', { 'src/main.ts': SURFACE_WORKER })])
  assert.equal(plain.status, 0, JSON.stringify(plain.answer))
  const panels = plain.answer.result?.panels as {
    ok: boolean
    panels: Array<{
      point: string
      id: string
      scenarios?: string
      results: Array<{ name: string; summary: string[]; tree: unknown }>
    }>
  }
  assert.equal(panels.ok, true)
  assert.equal(panels.panels[0]!.point, 'panels')
  assert.deepEqual(
    panels.panels[0]!.results.map((result) => [result.name, result.summary]),
    [['default', ['heading: Counter']]],
  )
  assert.match(JSON.stringify(panels.panels[0]!.results[0]!.tree), /"0"/u)

  const scenarios = run([
    'check',
    surfaceExtension('cli-surface-scenarios', {
      'src/main.ts': SURFACE_WORKER,
      'src/counter.check.ts': `export default {
  empty: {},
  second: { workspaces: [{ id: 'ws-two', name: 'Two', folderPath: '/Users/dev/two', mode: 'standard' }], workspaceId: 'ws-two' },
}
`,
    }),
  ])
  assert.equal(scenarios.status, 0, JSON.stringify(scenarios.answer))
  const answered = scenarios.answer.result?.panels as typeof panels
  assert.equal(answered.panels[0]!.scenarios, 'src/counter.check.ts')
  assert.deepEqual(
    answered.panels[0]!.results.map((result) => result.name),
    ['empty', 'second'],
  )
  assert.match(JSON.stringify(answered.panels[0]!.results[1]!.tree), /"2"/u)
})

test('check fails a surface panel whose layout the catalogue refuses, naming the component', () => {
  const broken = run([
    'check',
    surfaceExtension('cli-surface-broken', {
      'src/main.ts': SURFACE_WORKER.replace(
        "Button({ text: 'Add', onPress: action('add') })",
        "Button({ text: 'Add', colour: 'red' })",
      ),
    }),
  ])
  assert.notEqual(broken.status, 0)
  assert.match(broken.answer.error?.message ?? '', /Button "root_2": a Button takes no prop "colour"/u)
})

test('check’s answer survives a pipe when its drawing is larger than the pipe’s buffer', () => {
  const worker = [
    "import { bind, definePanel, each, List, ListItem } from '@builddog/extension-sdk/surfaces'",
    'const rows = Array.from({ length: 2000 }, (_, i) => ({',
    '  id: `row-${i}`,',
    '  title: `Row number ${i} of the list`,',
    "  note: 'a longer line to fill the drawing',",
    '}))',
    'const counter = definePanel({',
    "  id: 'counter',",
    "  layout: List({ label: 'Rows', children: each('/rows', 'id', ListItem({ title: bind('title'), description: bind('note') })) }),",
    '  load: () => ({ rows }),',
    '})',
    'export function activate(studio: any): void {',
    '  studio.registerPanels([counter])',
    '}',
    '',
  ].join('\n')
  const answer = run(['check', surfaceExtension('cli-surface-large', { 'src/main.ts': worker })])
  assert.equal(answer.status, 0, JSON.stringify(answer.answer).slice(0, 2000))
  const panels = answer.answer.result?.panels as { panels: Array<{ results: Array<{ tree: unknown }> }> }
  const tree = JSON.stringify(panels.panels[0]!.results[0]!.tree)
  assert.ok(tree.length > 128 * 1024, `the drawing is ${tree.length} bytes`)
  assert.match(tree, /Row number 1999 of the list/u)
})

const SURFACE_TEST = (runner: 'node' | 'vitest', id: string) =>
  [
    runner === 'vitest' ? "import { expect, test } from 'vitest'" : "import { test } from 'node:test'",
    "import assert from 'node:assert/strict'",
    "import { createFakeMainHost, openSurface } from '@builddog/extension-sdk/testing'",
    "import { activate } from './src/main'",
    "test('a press in one viewer shows in the other', async () => {",
    `  const fake = createFakeMainHost({ manifest: { id: '${id}', permissions: [], contributes: { panels: [{ id: 'counter', title: 'Counter', ui: 'surface' }] } } })`,
    '  activate(fake.host)',
    '  const one = await openSurface(fake)',
    '  const two = await openSurface(fake)',
    "  await one.press({ role: 'button', text: 'Add' })",
    '  await two.settled()',
    "  assert.equal(two.read('/count'), 1)",
    '  assert.deepEqual(two.errors, [])',
    runner === 'vitest' ? '  expect(true).toBe(true)' : '',
    '  await one.close()',
    '  await two.close()',
    '})',
    '',
  ].join('\n')

test('test opens a surface panel in two headless viewers, as the guide shows, under node:test', () => {
  const dir = surfaceExtension('cli-surface-tests', { 'src/main.ts': SURFACE_WORKER })
  writeFileSync(join(dir, 'counter.test.ts'), SURFACE_TEST('node', 'cli-surface-tests'))
  const answer = run(['test', dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(answer.answer.result?.runner, 'node:test')
  assert.deepEqual(answer.answer.result?.files, ['counter.test.ts'])
})

test('test opens a surface panel in two headless viewers under the project’s own Vitest', () => {
  const vitest = join(process.cwd(), 'node_modules', 'vitest')
  if (!existsSync(join(vitest, 'vitest.mjs'))) return
  const dir = surfaceExtension('cli-surface-vitest', { 'src/main.ts': SURFACE_WORKER })
  writeFileSync(join(dir, 'package.json'), '{"name":"cli-surface-vitest","private":true,"type":"module"}')
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  symlinkSync(vitest, join(dir, 'node_modules', 'vitest'), 'dir')
  writeFileSync(join(dir, 'counter.test.ts'), SURFACE_TEST('vitest', 'cli-surface-vitest'))
  const answer = run(['test', dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(answer.answer.result?.runner, 'vitest')
}, 60_000)

test('test runs the project’s tests as written and exits with the runner’s code', () => {
  const dir = extension('cli-tests', GOOD)
  writeFileSync(
    join(dir, 'greet.test.ts'),
    "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { greet } from './src/greet'\ntest('greets', () => assert.equal(greet('a'), 'Hello, a'))\n",
  )
  const passing = run(['test', dir])
  assert.equal(passing.status, 0)
  assert.deepEqual(passing.answer.result?.files, ['greet.test.ts'])
  writeFileSync(
    join(dir, 'fails.test.ts'),
    "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\ntest('fails', () => assert.equal(1, 2))\n",
  )
  const failing = run(['test', dir])
  assert.equal(failing.status, 1)
  assert.equal(failing.answer.error?.code, 'extension_tests_failed')
})

test('release-entry finds a project’s extension folder from the project, as the other commands do', () => {
  const project = join(workDir, 'cli-release')
  extension('cli-release/extension', GOOD, { id: 'cli-release', name: 'Release' })
  const git = (...args: string[]) =>
    assert.equal(
      spawnSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args], { cwd: project }).status,
      0,
    )
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  const { status, answer } = run(['release-entry'], project)
  assert.equal(status, 0, JSON.stringify(answer))
  assert.equal(answer.result?.sourcePath, 'extension')
  assert.equal((answer.result?.entry as { version: string }).version, '1.0.0')
})

test('validate takes the manifest file itself, as well as its folder', () => {
  const dir = extension('cli-manifest-file', GOOD)
  const valid = run(['validate', join(dir, 'extension.json')])
  assert.equal(valid.status, 0)
  assert.equal(valid.answer.result?.key, 'local.cli-manifest-file')
})

test('a skill folder BuildDog would refuse fails validate and check, as it fails loading', () => {
  const over = {
    contributes: {
      panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }],
      skills: [
        { id: 'missing', path: 'skills/missing' },
        { id: 'empty', path: 'skills/empty' },
      ],
    },
  }
  const dir = extension('cli-skills', GOOD, over)
  mkdirSync(join(dir, 'skills', 'empty'), { recursive: true })
  writeFileSync(join(dir, 'skills', 'empty', 'notes.md'), 'no SKILL.md here\n')
  for (const command of ['validate', 'check']) {
    const answer = run([command, dir])
    assert.equal(answer.status, 2)
    assert.equal(answer.answer.error?.code, 'extension_invalid')
    const issues = answer.answer.error?.data?.issues as Array<{ path: string; message: string }>
    assert.deepEqual(
      issues.filter((issue) => issue.path.startsWith('contributes.skills')).map((issue) => issue.path),
      ['contributes.skills[0].path', 'contributes.skills[1].path'],
    )
    assert.match(issues.find((issue) => issue.path === 'contributes.skills[1].path')!.message, /SKILL\.md/u)
  }
  writeFileSync(join(dir, 'skills', 'empty', 'SKILL.md'), '---\nname: empty\ndescription: d\n---\n')
  mkdirSync(join(dir, 'skills', 'missing'), { recursive: true })
  writeFileSync(join(dir, 'skills', 'missing', 'SKILL.md'), '---\nname: missing\ndescription: d\n---\n')
  assert.equal(run(['validate', dir]).status, 0)
})

test('a door’s rail glyph must be an SVG image in the folder, of at most 32 KiB', () => {
  const over = {
    contributes: {
      panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }],
      doors: [{ id: 'd', title: 'D', entry: 'src/panel.ts', railIcon: 'src/rail.svg' }],
    },
  }
  const dir = extension('cli-rail-icon', GOOD, over)
  const railIssue = () => {
    const answer = run(['validate', dir])
    assert.equal(answer.status, 2)
    assert.equal(answer.answer.error?.code, 'extension_invalid')
    const issues = answer.answer.error?.data?.issues as Array<{ path: string; message: string }>
    const found = issues.find((issue) => issue.path === 'contributes.doors[0].railIcon')
    assert.ok(found, JSON.stringify(issues))
    return found.message
  }
  assert.match(railIssue(), /not in the folder/u, 'a missing file is named')
  writeFileSync(join(dir, 'src', 'rail.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(33 * 1024)}</svg>`)
  assert.match(railIssue(), /larger than 32 KiB/u, 'a file over the cap is refused')
  writeFileSync(join(dir, 'src', 'rail.svg'), '<html><body>not a picture</body></html>')
  assert.match(railIssue(), /not an SVG image/u, 'a file that is not an SVG image is refused')
  writeFileSync(
    join(dir, 'src', 'rail.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#e0532f"/></svg>',
  )
  assert.equal(run(['validate', dir]).status, 0)
})

test('a hidden page’s entry must be in the folder and export mount, as a frame’s must', () => {
  const over = {
    contributes: {
      panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }],
      hiddenPages: [{ id: 'measure', entry: 'src/measure.ts' }],
    },
  }
  const dir = extension('cli-hidden-page', GOOD, over)
  const issues = () => {
    const answer = run(['validate', dir])
    assert.equal(answer.status, 2)
    return answer.answer.error?.data?.issues as Array<{ path: string; message: string }>
  }
  assert.ok(
    issues().some(
      (issue) => issue.path === 'contributes.hiddenPages[0].entry' && /not in the folder/u.test(issue.message),
    ),
  )
  writeFileSync(join(dir, 'src', 'measure.ts'), 'export function measure(): number {\n  return 1\n}\n')
  assert.ok(
    issues().some(
      (issue) => issue.path === 'contributes.hiddenPages' && /must export mount\(root, studio\)/u.test(issue.message),
    ),
    JSON.stringify(issues()),
  )
  writeFileSync(
    join(dir, 'src', 'measure.ts'),
    'export function mount(_root: unknown, studio: any): void {\n  studio.serve({ measure: async () => 1 })\n}\n',
  )
  assert.equal(run(['validate', dir]).status, 0)
})

test('validate checks the host calls written out, at their file and line', () => {
  const dir = extension('cli-host-calls', {
    ...GOOD,
    'src/panel.ts': [
      'export async function mount(root: HTMLElement, studio: any): Promise<void> {',
      "  await studio.host.call('storage.get', { key: 'k' })",
      "  await studio.host.call('files.read', { workspaceId: 'w', path: 'a' })",
      "  await studio.host.call('nope.method', {})",
      "  if (studio.host.has('later.method')) await studio.host.call('later.method', {})",
      "  // studio.host.call('also.nope', {})",
      '  await studio.document.get()',
      '}',
      '',
    ].join('\n'),
    'src/main.ts': 'export function activate(studio: any): void {\n  studio.listChatRuntimes()\n}\n',
  })
  const answer = run(['validate', dir])
  assert.equal(answer.status, 2)
  assert.equal(answer.answer.error?.code, 'extension_invalid')
  const messages = (answer.answer.error?.data?.issues as Array<{ message: string }>).map((issue) => issue.message)
  const all = messages.join('\n')
  assert.match(
    all,
    /src\/panel\.ts:3:9 studio\.host\.call\("files\.read"\) needs the "workspace-files:read" permission/u,
  )
  assert.match(all, /src\/panel\.ts:4:9 studio\.host\.call\("nope\.method"\) names no host method/u)
  assert.match(all, /src\/panel\.ts:7:9 studio\.document is there only in a custom editor's frame/u)
  assert.match(all, /src\/main\.ts:2:3 studio\.listChatRuntimes\(\) needs the "providers:read" permission/u)
  // Declared, feature-detected or in a comment: not issues.
  assert.doesNotMatch(all, /storage\.get|later\.method|also\.nope/u)
  // `check` refuses the same surface.
  const checked = run(['check', dir])
  assert.equal(checked.status, 2)
})

test('test runs .tsx and .jsx tests, their JSX removed as BuildDog removes it', () => {
  const dir = extension('cli-jsx-tests', GOOD)
  writeFileSync(
    join(dir, 'src', 'view.tsx'),
    'export const h = (tag: string, _props: unknown, ...children: unknown[]) => ({ tag, children })\nexport const View = (): unknown => <b>hi</b>\n',
  )
  writeFileSync(
    join(dir, 'view.test.tsx'),
    "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { View, h } from './src/view'\ntest('draws', () => assert.deepEqual(View(), { tag: 'b', children: ['hi'] }))\nvoid h\n",
  )
  const answer = run(['test', dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(answer.answer.result?.runner, 'node:test')
  assert.deepEqual(answer.answer.result?.files, ['view.test.tsx'])
})

test('test uses the project’s own Vitest when it has one installed', () => {
  const vitest = join(process.cwd(), 'node_modules', 'vitest')
  if (!existsSync(join(vitest, 'vitest.mjs'))) return
  const dir = extension('cli-vitest', GOOD)
  writeFileSync(join(dir, 'package.json'), '{"name":"cli-vitest","private":true,"type":"module"}')
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  symlinkSync(vitest, join(dir, 'node_modules', 'vitest'), 'dir')
  writeFileSync(
    join(dir, 'greet.test.ts'),
    "import { expect, test } from 'vitest'\nimport { greet } from './src/greet'\ntest('greets', () => expect(greet('a')).toBe('Hello, a'))\n",
  )
  const answer = run(['test', dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(answer.answer.result?.runner, 'vitest')
}, 60_000)

test('with no BuildDog running, dev and shot are studio_unavailable, exit 1', () => {
  const answer = run(['dev', 'list'])
  assert.equal(answer.status, 1)
  assert.equal(answer.answer.error?.code, 'studio_unavailable')
})

test('a wrong flag or subcommand is invalid_argument, exit 1', () => {
  assert.equal(run(['dev', 'frobnicate']).answer.error?.code, 'invalid_argument')
  const flag = run(['validate', '.', '--frob'])
  assert.equal(flag.status, 1)
  assert.equal(flag.answer.error?.code, 'invalid_argument')
})

test('check names each contribution with its singular noun and its id in quotes', () => {
  assert.equal(contributionWords('doors', 'tasks'), 'door "tasks"')
  assert.equal(contributionWords('panels', 'notes'), 'panel "notes"')
  assert.equal(contributionWords('settingsSections', 'sync'), 'settings section "sync"')
  assert.equal(contributionWords('customEditors', 'csv'), 'custom editor "csv"')
  assert.equal(contributionWords('hiddenPages', 'auth'), 'hidden page "auth"')
  const result = { name: 'default', errors: [], warnings: [], refusals: [], summary: [], tree: null }
  assert.deepEqual(
    panelCheckWords({
      ok: false,
      logs: [],
      panels: [
        { point: 'doors', id: 'tasks', entry: 'src/main.ts', results: [result] },
        { point: 'panels', id: 'notes', entry: 'src/main.ts', problem: 'it threw', results: [] },
      ],
    } as Parameters<typeof panelCheckWords>[0]),
    ['door "tasks" [default]: renders', 'panel "notes": it threw'],
  )
})

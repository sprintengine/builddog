#!/usr/bin/env node
// Acceptance check for @builddog/extension-sdk:
// 1. The package builds standalone and `npm pack` produces a tarball.
// 2. The packed d.ts public surface contains no `any`.
// 3. Every entry point in the `exports` map resolves from the tarball, every
//    name it exports can be imported through the package, and no exported
//    declaration leans on a type the package does not export. The subpaths
//    the SDK no longer has stay gone, and `./extension.schema.json` ships.
// 4. The committed external fixture, an extension.json project, compiles
//    against the tarball types only.
// 5. The fixture loads the way Studio loads an extension, with no build step:
//    against the tarball's own validator, source loader and fakes, in plain
//    Node, its manifest validates, every surface's module graph builds as its
//    frame builds it, its worker activates from source (types stripped by the
//    SDK's source hooks) and serves what the manifest declares, and its probe
//    panel, loaded the same way, mounts and says it is ready.

import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const repoRoot = process.cwd()
const sdkDir = join(repoRoot, 'packages', 'extension-sdk')
const fixtureDir = join(sdkDir, 'test-fixtures', 'external-project')

const run = (command, cwd) => {
  console.log(`$ ${command}`)
  execSync(command, { cwd, stdio: 'inherit' })
}

// `build` clears dist first, so a source file that was deleted or moved can
// never ship as a stale declaration.
run('npm run build', sdkDir)

const packOutput = execSync('npm pack --pack-destination test-fixtures', { cwd: sdkDir }).toString('utf8').trim()
const tarball = packOutput.split('\n').at(-1)
if (!tarball?.endsWith('.tgz')) {
  throw new Error(`npm pack did not report a tarball (got "${tarball}").`)
}
console.log(`packed ${tarball}`)

const publicTypes = readFileSync(join(sdkDir, 'dist', 'index.d.ts'), 'utf8')
const anyUses = publicTypes.match(/\bany\b/g) ?? []
if (anyUses.length > 0) {
  throw new Error(`SDK public surface contains ${anyUses.length} use(s) of \`any\`.`)
}
for (const forbiddenExport of ['AutomationsProviderRegistryToken', 'AutomationsProviderRegistry']) {
  if (publicTypes.includes(forbiddenExport)) {
    throw new Error(`SDK public surface exposes forbidden raw Automations registry contract: ${forbiddenExport}.`)
  }
}
console.log('public surface contains no `any`')

run(`npm install --no-save --no-package-lock --no-audit --no-fund ../${tarball}`, fixtureDir)

// Every entry point must be reachable the way an extension author reaches it:
// through the INSTALLED package's `exports` map, with declarations and code
// behind it. The JSON Schemas are the entries with neither: plain files.
const installedDir = join(fixtureDir, 'node_modules', '@builddog', 'extension-sdk')
const installedManifest = JSON.parse(readFileSync(join(installedDir, 'package.json'), 'utf8'))
const SCHEMA_SUBPATH = './extension.schema.json'
const CATALOGUE_SCHEMA_SUBPATH = './catalogue.schema.json'
// The components catalogue's A2UI document: a plain JSON file, as the schemas are.
const COMPONENTS_CATALOG_SUBPATH = './components.catalog.json'
const SCHEMAS = [SCHEMA_SUBPATH, CATALOGUE_SCHEMA_SUBPATH, COMPONENTS_CATALOG_SUBPATH]
for (const subpath of [
  '.',
  './signing',
  './source',
  './scaffold',
  './guide',
  './testing',
  './components',
  './components/jsx-runtime',
  './surfaces',
  './surfaces/jsx-runtime',
  './catalogue',
  './release-entry',
  ...SCHEMAS,
]) {
  if (!installedManifest.exports?.[subpath]) {
    throw new Error(`packed @builddog/extension-sdk does not export "${subpath}".`)
  }
}
// An extension bundles its own UI: the host-bridged kit and its testing
// stand-ins are gone, and must not come back by accident.
for (const subpath of ['./ui', './surface', './testing/kit', './testing/register']) {
  if (installedManifest.exports?.[subpath]) {
    throw new Error(`packed @builddog/extension-sdk still exports "${subpath}", which the SDK no longer has.`)
  }
}
const entryPoints = Object.entries(installedManifest.exports ?? {}).filter(([subpath]) => !SCHEMAS.includes(subpath))
for (const [subpath, entry] of entryPoints) {
  if (!entry?.types || !entry?.default) {
    throw new Error(`packed @builddog/extension-sdk exports "${subpath}" without both types and default.`)
  }
  for (const relative of [entry.types, entry.default]) {
    if (!existsSync(join(installedDir, relative))) {
      throw new Error(
        `packed @builddog/extension-sdk exports "${subpath}" → ${relative}, which the tarball does not ship.`,
      )
    }
  }
}
console.log(`every entry point resolves from the tarball: ${entryPoints.map(([subpath]) => subpath).join(', ')}`)

// The schema an editor checks extension.json against, resolved through the
// exports map from the fixture as a tool would reach it.
const fixtureRequire = createRequire(join(fixtureDir, 'package.json'))
const schemaPath = fixtureRequire.resolve('@builddog/extension-sdk/extension.schema.json')
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))
if (typeof schema.$schema !== 'string' || schema.type !== 'object' || typeof schema.properties !== 'object') {
  throw new Error(`${SCHEMA_SUBPATH} in the tarball is not the extension.json JSON Schema.`)
}
console.log(`${SCHEMA_SUBPATH} ships and resolves through the exports map`)

// A declaration the emitted .d.ts keeps without `export` is one an exported
// declaration refers to (tsc drops the rest), so it is a type a module author
// meets in a signature and cannot name. The published surface has none.
const installedDist = join(installedDir, 'dist')
const unexported = []
for (const file of readdirSync(installedDist).filter((name) => name.endsWith('.d.ts'))) {
  const source = readFileSync(join(installedDist, file), 'utf8')
  for (const match of source.matchAll(
    /^(?:declare )?(?:abstract class|class|const|enum|function|interface|let|namespace|type|var) ([A-Za-z_$][\w$]*)/gm,
  )) {
    unexported.push(`${file}: ${match[1]}`)
  }
}
if (unexported.length > 0) {
  throw new Error(`the published surface refers to types it does not export:\n  ${unexported.join('\n  ')}`)
}
console.log('every type the published surface refers to is exported')

// The names each entry point declares, read off its emitted declarations,
// following the `export { … } from './x.js'` re-exports the root index uses.
const declaredNames = (file) => {
  const source = readFileSync(file, 'utf8')
  if (/^export \* from/m.test(source)) {
    throw new Error(`${file} uses \`export *\`; list the names so this check can see them.`)
  }
  const names = [
    ...source.matchAll(
      /^export (?:declare )?(?:abstract class|class|const|enum|function|interface|let|namespace|type|var) ([A-Za-z_$][\w$]*)/gm,
    ),
  ].map((match) => match[1])
  for (const match of source.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) {
    for (const specifier of match[1].split(',')) {
      const name = specifier
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .at(-1)
      if (name) names.push(name)
    }
  }
  return [...new Set(names)].sort()
}

// Import every one of those names through the package specifier a module
// author writes, and compile it with the fixture below: a name that the
// declarations list but the `exports` map does not reach fails here.
// Under test/, so nothing of it is ever in the extension's own folder.
const probePath = join(fixtureDir, 'test', 'export-probe.ts')
let probedNames = 0
const probeImports = entryPoints.map(([subpath, entry], index) => {
  const specifier = subpath === '.' ? '@builddog/extension-sdk' : `@builddog/extension-sdk/${subpath.slice(2)}`
  const names = declaredNames(join(installedDir, entry.types))
  if (subpath === '.' && names.length === 0) throw new Error('the root entry point declares no exports.')
  probedNames += names.length
  // Aliased per entry point: two entry points may export the same name, and
  // one file cannot import a name twice.
  const aliased = names.map((name) => `${name} as entry${index}_${name}`)
  return names.length > 0 ? `import type { ${aliased.join(', ')} } from '${specifier}'` : ''
})
writeFileSync(
  probePath,
  `// Generated by scripts/verify-extension-sdk-pack.mjs; removed after the check.\n${probeImports.filter(Boolean).join('\n')}\n`,
)

// Typechecks the fixture's extension (worker, surfaces), its own test against
// the fakes, and the export probe written above.
try {
  run('npx tsc -p tsconfig.json', fixtureDir)
} finally {
  rmSync(probePath, { force: true })
}
console.log(`every exported name (${probedNames}) imports through its entry point`)

// Load the fixture as Studio loads it, from source, against the tarball's own
// code in plain Node. Each surface's module graph is built as its frame's is
// (relative imports only, types removed); the worker is imported through the
// tarball's source hooks, which strip its types as Studio's worker process
// does. The probe panel is loaded the same way and mounted, as its frame would
// mount it, into a small stand-in document: it is plain DOM, and it must draw
// its 200 rows and say it is ready.
const sourceHooks = pathToFileURL(join(installedDir, 'dist', 'source-hooks.js')).href
if (!existsSync(join(installedDir, 'dist', 'source-hooks.js'))) {
  throw new Error(
    'packed @builddog/extension-sdk does not ship dist/source-hooks.js, which loads a worker from source.',
  )
}
const runtimeProbe = join(fixtureDir, 'runtime-probe.mjs')
writeFileSync(
  runtimeProbe,
  `${[
    "import assert from 'node:assert/strict'",
    "import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'",
    "import { join } from 'node:path'",
    "import { pathToFileURL } from 'node:url'",
    "import { EXTENSION_SURFACE_POINTS, validateExtensionManifest } from '@builddog/extension-sdk'",
    "import { buildSurfaceModules, formatSourceProblem } from '@builddog/extension-sdk/source'",
    "import { createFakeFrameHost, createFakeMainHost } from '@builddog/extension-sdk/testing'",
    `import { installTypeScriptHooks } from ${JSON.stringify(sourceHooks)}`,
    "const root = realpathSync('extension')",
    "const result = validateExtensionManifest(JSON.parse(readFileSync(join(root, 'extension.json'), 'utf8')), { authoring: true })",
    'assert.ok(result.ok, JSON.stringify(result.ok ? [] : result.issues))',
    'const { manifest } = result',
    'const read = (path) => {',
    '  const file = join(root, path)',
    "  return existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : null",
    '}',
    'const surfaces = EXTENSION_SURFACE_POINTS.flatMap((point) => manifest.contributes[point].map((surface) => ({ point, ...surface })))',
    'for (const surface of surfaces) {',
    '  const graph = buildSurfaceModules(surface.entry, read)',
    '  assert.ok(graph.ok, `${surface.entry}: ${graph.ok ? "" : formatSourceProblem(graph.problem)}`)',
    '}',
    'installTypeScriptHooks(root)',
    'const worker = await import(pathToFileURL(join(root, manifest.main)).href)',
    'const activate = worker.activate ?? worker.default',
    "assert.equal(typeof activate, 'function', 'the worker exports activate')",
    'const main = createFakeMainHost({ manifest })',
    'await activate(main.host)',
    'const declared = main.methods.declared()',
    'for (const command of manifest.contributes.commands.filter((command) => !command.action)) {',
    "  assert.ok(declared.some((method) => method.name === command.id && method.access === 'operate'), command.id)",
    '}',
    'const tools = main.tools.list().map((tool) => tool.name)',
    'for (const tool of manifest.contributes.mcpTools) assert.ok(tools.includes(tool.name), tool.name)',
    'assert.deepEqual(main.undeclared, [])',
    'const element = (tag) => ({',
    '  tag, children: [], style: {}, textContent: "", attributes: {},',
    '  setAttribute(name, value) { this.attributes[name] = value },',
    '  append(...nodes) { this.children.push(...nodes) },',
    '  replaceChildren(...nodes) { this.children = nodes },',
    '  remove() {},',
    '})',
    "const panelRoot = { ...element('div'), ownerDocument: { createElement: element } }",
    'const frame = createFakeFrameHost({ manifest, main })',
    "const probe = surfaces.find((surface) => surface.id === 'probe')",
    "assert.ok(probe, 'the fixture declares its probe panel')",
    'const entry = await import(pathToFileURL(join(root, probe.entry)).href)',
    "assert.equal(typeof entry.mount, 'function', probe.entry)",
    "const close = await frame.mount(entry, { point: probe.point, id: probe.id, workspaceId: 'ws-app' }, panelRoot)",
    "assert.equal(panelRoot.children.at(-1).children.length, 200, 'the probe draws 200 rows')",
    "assert.deepEqual(frame.readied.map((ready) => ready.id), ['probe'])",
    'close()',
    'assert.deepEqual(frame.undeclared, [])',
    "console.log(`loaded from source: ${surfaces.map((surface) => surface.entry).join(', ')} and ${manifest.main}`)",
  ].join('\n')}\n`,
)
try {
  run('node runtime-probe.mjs', fixtureDir)
} finally {
  rmSync(runtimeProbe, { force: true })
}
console.log(
  "the fixture loads from source on the tarball's own code: its surfaces' graphs build, the worker serves what it declares, the probe draws and is ready",
)

// 6. A surface panel defined with the tarball's builders opens in the testing
//    kit's headless viewer, which runs the reader bundled in the tarball. The
//    A2UI package that the reader wraps is inside that bundle, never one of
//    the author's dependencies.
for (const file of ['surface-reader.js', 'surface-reader.licenses.txt']) {
  if (!existsSync(join(installedDir, 'dist', file)))
    throw new Error(`packed @builddog/extension-sdk does not ship dist/${file}, which the headless viewer runs.`)
}
if (existsSync(join(fixtureDir, 'node_modules', '@a2ui')))
  throw new Error("installing the SDK installed @a2ui: the surface reader's dependencies belong inside its bundle.")
const surfaceProbe = join(fixtureDir, 'surface-probe.mjs')
writeFileSync(
  surfaceProbe,
  `${[
    "import assert from 'node:assert/strict'",
    "import { action, bind, Button, definePanel, Stack, Text } from '@builddog/extension-sdk/surfaces'",
    "import { openSurface } from '@builddog/extension-sdk/testing'",
    'const panel = definePanel({',
    "  id: 'counter',",
    "  layout: Stack({ children: [Text({ text: bind('/count') }), Button({ text: 'Add', onPress: action('add') })] }),",
    '  load: () => ({ count: 0 }),',
    "  actions: { add: ({ model }) => model.write('/count', model.read('/count') + 1) },",
    '})',
    'const view = await openSurface(panel)',
    "await view.press({ role: 'button', text: 'Add' })",
    "assert.equal(view.find({ type: 'Text' }).text, '1')",
    'assert.deepEqual(view.errors, [])',
    'await view.close()',
  ].join('\n')}\n`,
)
try {
  run('node surface-probe.mjs', fixtureDir)
} finally {
  rmSync(surfaceProbe, { force: true })
}
console.log("a surface panel opens in the headless viewer on the tarball's bundled reader")

console.log('extension-sdk pack verification passed')

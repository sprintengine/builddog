#!/usr/bin/env node
// Bundles the surface reader (packages/surface-reader) into
// dist/surface-reader.js, for the testing kit's headless viewer of a surface
// panel. The reader and the A2UI package that it wraps are inlined, so an
// author's project gets neither that package nor its zod 3 in its own
// dependencies, and the viewer runs exactly the reader that BuildDog pins.
// Nothing in the bundle is the SDK's API: only testing-surfaces.ts loads it.
//
// The notices of every package that the bundle holds go beside it, in
// dist/surface-reader.licenses.txt.
//
// Run by the SDK's `build` script, after tsc.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const SDK_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const READER_ENTRY = join(SDK_DIR, '..', 'surface-reader', 'src', 'index.ts')
const OUT_FILE = join(SDK_DIR, 'dist', 'surface-reader.js')
const LICENSES_FILE = join(SDK_DIR, 'dist', 'surface-reader.licenses.txt')

const result = await build({
  entryPoints: [READER_ENTRY],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2022',
  legalComments: 'none',
  metafile: true,
  outfile: OUT_FILE,
  banner: {
    js: '// The BuildDog surface reader, bundled for the testing kit. Not API. Notices: surface-reader.licenses.txt.',
  },
  logLevel: 'warning',
})

/** The folder of the package that a bundled file belongs to, or null for this repository's own code. */
function packageDirOf(input) {
  const marker = 'node_modules/'
  const at = input.lastIndexOf(marker)
  if (at < 0) return null
  const rest = input.slice(at + marker.length).split('/')
  const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
  return join(process.cwd(), input.slice(0, at + marker.length), name)
}

const packages = new Map()
for (const input of Object.keys(result.metafile.inputs)) {
  const dir = packageDirOf(input)
  if (!dir || packages.has(dir)) continue
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const licenseFile = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'license.md'].find((name) =>
    existsSync(join(dir, name)),
  )
  if (!licenseFile) throw new Error(`${manifest.name} has no licence file to ship beside the bundled reader.`)
  packages.set(dir, {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license,
    text: readFileSync(join(dir, licenseFile), 'utf8').trim(),
  })
}

const own = readFileSync(join(SDK_DIR, '..', 'surface-reader', 'LICENSE'), 'utf8').trim()
const sections = [
  'dist/surface-reader.js bundles the BuildDog surface reader and the packages below.',
  `@builddog/surface-reader\n\n${own}`,
  ...[...packages.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((each) => `${each.name} ${each.version} (${each.license})\n\n${each.text}`),
]
writeFileSync(LICENSES_FILE, `${sections.join('\n\n' + '-'.repeat(72) + '\n\n')}\n`)
console.log(`bundled the surface reader with ${[...packages.values()].map((each) => each.name).join(', ')}`)

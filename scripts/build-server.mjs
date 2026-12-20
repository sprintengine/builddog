#!/usr/bin/env node
// Builds the Studio server (src/server/main.ts) into one CommonJS file that
// plain Node runs: `node out/server/server.cjs`.
//
// CommonJS, like the main process bundle the same source is built into, so the
// two run the same code the same way: `require` and `__dirname` are real, and a
// dependency is loaded exactly as main loads it. Dependencies stay in
// node_modules beside the checkout (or the app archive) rather than inlined.
//
// `--wsl` builds the other shape: the tree a WSL distribution runs
// (`out/wsl-server/`, phase 7), and an SSH machine too (phase 8), which has
// no node_modules to load from. There
// every dependency is inlined, the two runtime packages a chat loads on first
// use included, and the tree carries the resources the core reads from an
// installed build's resources directory, the stdio bridge's relay, and its
// build identity (`build.json`). The
// app streams it into each distribution once per version.
//
// The tree also carries the terminal module for each kind of SSH machine
// that it has a native build for, under `pty/<target>/`. An SSH install puts
// the machine's own in place as `node_modules/node-pty/` (ssh-install.ts).
//
// The build fails if anything the server would load reaches Electron or the
// updater, naming the file that imported it:
// the import-graph guard (src/server/electron-boundary.test.ts) says the same
// in the test suite, this says it before a bundle that cannot start is written.

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ENTRY = 'src/server/main.ts'
// The entry an extension's worker process is forked from, built beside the
// server as `extension-worker.cjs` (src/server/extensions/workers/worker-process.ts).
const WORKER_ENTRY = 'src/server/extensions/workers/worker-entry.ts'
export const DEFAULT_SERVER_OUTFILE = join(ROOT, 'out', 'server', 'server.cjs')
export const DEFAULT_WSL_SERVER_DIR = join(ROOT, 'out', 'wsl-server')

// What the WSL tree carries from resources/, laid out as an installed build's
// resources directory: the MCP bridge agents run to reach the gateway, the
// hook reporters and the Claude plugin a chat is launched with, the CLI
// manifests the providers read, and the skills a launch can deliver.
const WSL_RESOURCES = ['automation', 'hooks', 'plugins', 'studio-plugin', 'builtin-skills']

// What only the desktop shell may load. Reaching one of them from the server
// is a wiring bug, not a missing dependency.
//
// The terminal's native module (node-pty) is the server's: its terminal
// runtime loads it on first use (terminal-runtime.ts `loadPty`). It stays
// external in both shapes: beside node_modules it loads from there. A WSL
// tree starts without it and serves no terminals (`ptyAvailable`). An SSH
// machine is given its own build beside the server (`pty/` below).
const SHELL_ONLY = /^(electron|electron-updater)(\/|$)/

function buildIdentity() {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  let commit = null
  try {
    commit =
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
  } catch {
    // Not a checkout (a source tarball): the identity says so.
  }
  return { version, commit, builtAt: new Date().toISOString() }
}

const shellOnlyGuard = {
  name: 'studio-server-shell-only',
  setup(context) {
    context.onResolve({ filter: SHELL_ONLY }, (args) => ({
      errors: [
        {
          text: `${relative(ROOT, args.importer) || args.importer} imports ${args.path}, which only the desktop shell can load.`,
        },
      ],
    }))
  },
}

/** Build the server bundle; resolves to the file written. */
export async function buildStudioServer({ outfile = DEFAULT_SERVER_OUTFILE, sourcemap = true } = {}) {
  await build({
    ...common(),
    outfile,
    packages: 'external',
    sourcemap,
    define: { __STUDIO_SERVER_BUILD__: JSON.stringify(buildIdentity()), __STUDIO_SERVER_SELF_CONTAINED__: 'false' },
  })
  await buildWorkerEntry(join(dirname(outfile), 'extension-worker.cjs'), sourcemap)
  // The bundle lends a worker the checkout's SDK (worker-process.ts
  // `resolveExtensionSdkRoot`), which a clean install has not built.
  ensureExtensionSdk()
  return outfile
}

/**
 * Build the tree a WSL distribution runs: `server.cjs` with every dependency
 * inlined, the stdio bridge's relay, and `resources/`. Resolves to the
 * directory, which is replaced whole.
 */
export async function buildWslServerTree({ outDir = DEFAULT_WSL_SERVER_DIR } = {}) {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  // One identity for the bundle and the file beside it: the Windows side
  // reads `build.json` from the tree it ships, and the server says the same
  // identity in its `boot` frame, so a server that is not this exact build
  // (another copy of the app replaced the tree between the launch script's
  // check and its exec) is told apart before it is handed anything.
  const identity = buildIdentity()
  await build({ ...wslServerOptions(identity), outfile: join(outDir, 'server.cjs') })
  await buildWorkerEntry(join(outDir, 'extension-worker.cjs'), false)
  writeFileSync(join(outDir, 'build.json'), `${JSON.stringify(identity, null, 2)}\n`)
  // The relay: WSL's stdio bridge, and an SSH machine's multiplexing relay
  // (`bridge.mjs --mux`, phase 8), which imports its codec from beside it.
  for (const name of ['bridge.mjs', 'relay-mux.mjs'])
    cpSync(join(ROOT, 'resources', 'wsl-server', name), join(outDir, name))
  for (const name of WSL_RESOURCES) {
    cpSync(join(ROOT, 'resources', name), join(outDir, 'resources', name), { recursive: true })
  }
  writePtyTargets(outDir)
  // The extension SDK a worker imports when it does not carry it
  // (worker-process.ts `resolveExtensionSdkRoot`), copied into the tree.
  const sdk = ensureExtensionSdk()
  const runtime = join(outDir, 'resources', 'extension-sdk-runtime')
  cpSync(join(sdk, 'dist'), join(runtime, 'dist'), { recursive: true })
  cpSync(join(sdk, 'package.json'), join(runtime, 'package.json'))
  // What the agents' `extension.create` and `extension.guide` read on that
  // machine, laid out as an installed build's resources (extension-scaffold.ts
  // `resolveScaffoldRoots`): the templates, the guide, and the SDK's tarball
  // that a new project depends on, when `npm run sdk:bundle` packed one.
  cpSync(join(sdk, 'templates'), join(outDir, 'resources', 'sdk-templates'), { recursive: true })
  cpSync(join(sdk, 'guide'), join(outDir, 'resources', 'sdk-guide'), { recursive: true })
  const tarballs = join(ROOT, 'resources', 'extension-sdk')
  if (existsSync(tarballs))
    cpSync(tarballs, join(outDir, 'resources', 'extension-sdk'), {
      recursive: true,
      filter: (source) => source === tarballs || source.endsWith('.tgz'),
    })
  return outDir
}

// The kinds of SSH machine (wsl-node-runtime.ts `RemoteNodeTarget`), each of
// which runs the terminal module's build for its own system and processor.
export const PTY_TARGETS = ['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64']
// Where the release puts the builds that it made on other runners: one
// `<target>/pty.node` each (.github/workflows/release.yml).
export const DEFAULT_PTY_BUILDS_DIR = join(ROOT, 'out', 'pty-builds')

/**
 * The native build of the terminal module for one target, as files by name,
 * or null where none is at hand. The npm package carries the macOS builds.
 * The Linux ones are made on a Linux runner of that processor: handed over
 * in `builds`, or compiled by this checkout's own install on such a machine.
 */
export function ptyBuildFor(
  target,
  { builds = DEFAULT_PTY_BUILDS_DIR, pty = join(ROOT, 'node_modules', 'node-pty') } = {},
) {
  const prebuilt = join(pty, 'prebuilds', target)
  if (existsSync(join(prebuilt, 'pty.node'))) {
    const files = { 'pty.node': join(prebuilt, 'pty.node') }
    if (existsSync(join(prebuilt, 'spawn-helper'))) files['spawn-helper'] = join(prebuilt, 'spawn-helper')
    return files
  }
  if (existsSync(join(builds, target, 'pty.node'))) return { 'pty.node': join(builds, target, 'pty.node') }
  const compiled = join(pty, 'build', 'Release', 'pty.node')
  if (target === `${process.platform}-${process.arch}` && existsSync(compiled)) return { 'pty.node': compiled }
  return null
}

/**
 * Lay out the terminal module for each target that has a build, under
 * `pty/<target>/`, as the npm package lays itself out: its package file, its
 * licence, its JavaScript without the tests, and the build under
 * `prebuilds/<target>/`, where the module looks for it. A target with no
 * build gets no folder, and a machine of that kind runs without terminals.
 */
function writePtyTargets(outDir) {
  const pty = join(ROOT, 'node_modules', 'node-pty')
  for (const target of PTY_TARGETS) {
    const build = ptyBuildFor(target)
    if (!build) {
      process.stdout.write(`No terminal module for ${target}: its SSH machines will run without terminals.\n`)
      continue
    }
    const into = join(outDir, 'pty', target)
    for (const name of ['package.json', 'LICENSE']) cpSync(join(pty, name), join(into, name))
    cpSync(join(pty, 'lib'), join(into, 'lib'), {
      recursive: true,
      filter: (source) => !/\.test\.js$|\.map$/u.test(source),
    })
    for (const [name, from] of Object.entries(build)) cpSync(from, join(into, 'prebuilds', target, name))
  }
}

/**
 * The extension SDK that a server lends a worker which does not carry it.
 * A server without it would start and fail every such worker, so it is never
 * left out: built here when this checkout has not built it, and the build
 * stops if it cannot be. Resolves to the package's folder. A test run builds
 * it once before its workers start (tests/global-setup.ts), because two of
 * these builds at once would write one folder together.
 */
function ensureExtensionSdk() {
  const sdk = join(ROOT, 'packages', 'extension-sdk')
  if (!existsSync(join(sdk, 'dist', 'index.js')))
    execFileSync(
      process.execPath,
      [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(sdk, 'tsconfig.json')],
      { cwd: ROOT, stdio: 'inherit' },
    )
  if (!existsSync(join(sdk, 'dist', 'index.js')))
    throw new Error('packages/extension-sdk/dist could not be built, so the server would lend workers no SDK.')
  return sdk
}

/** The worker entry: one file, Node's own modules only. */
/** The WSL tree's server bundle, but for where it is written. */
function wslServerOptions(identity) {
  return {
    ...common(),
    // Inlined, so the tree runs with no node_modules beside it, but for the
    // pty module, which it does without (see SHELL_ONLY). The ESM runtime
    // packages read `import.meta.url` (to make a `require`), which a
    // CommonJS bundle answers with this file's own URL.
    external: ['electron', 'electron-updater', 'node-pty'],
    sourcemap: false,
    define: {
      __STUDIO_SERVER_BUILD__: JSON.stringify(identity),
      __STUDIO_SERVER_SELF_CONTAINED__: 'true',
      'import.meta.url': '__studioImportMetaUrl',
    },
    banner: { js: "const __studioImportMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  }
}

/**
 * The npm packages that the WSL tree's server and extension worker inline, as
 * folders from the checkout's root (`node_modules/a/node_modules/b`). The
 * desktop installer carries the tree, so its packages need their notices too
 * (scripts/third-party-notices.mjs). It bundles without writing anything.
 */
export async function wslServerBundledPackages() {
  const folders = new Set()
  const bundles = [
    { ...wslServerOptions(buildIdentity()), outfile: join(DEFAULT_WSL_SERVER_DIR, 'server.cjs') },
    { ...common(), entryPoints: [WORKER_ENTRY], outfile: join(DEFAULT_WSL_SERVER_DIR, 'extension-worker.cjs') },
  ]
  for (const options of bundles) {
    const { metafile } = await build({ ...options, write: false, metafile: true, logLevel: 'error' })
    for (const input of Object.keys(metafile.inputs)) {
      const folder = /^(.*node_modules\/(?:@[^/]+\/[^/]+|[^/]+))\//u.exec(input)?.[1]
      if (folder) folders.add(folder)
    }
  }
  return folders
}

async function buildWorkerEntry(outfile, sourcemap) {
  await build({
    ...common(),
    entryPoints: [WORKER_ENTRY],
    outfile,
    sourcemap,
  })
}

function common() {
  return {
    absWorkingDir: ROOT,
    entryPoints: [ENTRY],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    // Electron's own Node is 24; the floor is what the repository supports.
    target: 'node22.15',
    plugins: [shellOnlyGuard],
    logLevel: 'warning',
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // `--outfile <path>` writes the bundle somewhere else (the smoke test's own copy);
  // `--wsl [--out-dir <dir>]` builds the WSL tree instead.
  // `--require-pty` (a release) stops when any kind of SSH machine would be
  // left without its terminal module.
  if (process.argv.includes('--wsl')) {
    const at = process.argv.indexOf('--out-dir')
    const outDir = await buildWslServerTree(at > 0 ? { outDir: resolve(process.argv[at + 1]) } : {})
    process.stdout.write(`Built ${relative(process.cwd(), outDir) || outDir}\n`)
    const missing = PTY_TARGETS.filter(
      (target) => !existsSync(join(outDir, 'pty', target, 'prebuilds', target, 'pty.node')),
    )
    if (process.argv.includes('--require-pty') && missing.length > 0) {
      process.stderr.write(`The tree has no terminal module for ${missing.join(', ')}.\n`)
      process.exit(1)
    }
  } else {
    const at = process.argv.indexOf('--outfile')
    const outfile = await buildStudioServer(at > 0 ? { outfile: resolve(process.argv[at + 1]) } : {})
    process.stdout.write(`Built ${relative(process.cwd(), outfile)}\n`)
  }
}

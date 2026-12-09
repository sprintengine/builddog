// Start one extension worker from each packaged app, and fail when it does not
// come up.
//
// Every other test of an extension's worker runs the source. None runs what
// the installer carries, so a worker that the packaging broke reached a
// nightly: its entry was unpacked from app.asar and a chunk that it requires
// was not, and no extension started. check-app-asar.mjs now catches that one
// cause by reading the files. This catches every cause by doing what the app
// does: it forks the packaged worker entry with the packaged app's own binary,
// hands it a small extension written in TypeScript that imports the SDK the
// app lends, and waits for the worker to say that it is ready.
//
// It runs the packaged binary as Node, the way the app forks a worker, and
// that binary is the parent too: the worker's channel is V8's structured
// clone, which two different Node versions do not read from each other, and
// in the app both ends are the same binary. So this script starts itself again
// under the packaged binary (`--drive`), and that copy forks the worker. A
// package built for another machine (the Intel Mac app on an Apple silicon
// runner without a translator) cannot run here; the worker entry and the lent
// SDK are then run with this script's own Node, which still proves that the
// files are in place, and the line it prints says so.
//
//   node scripts/release/smoke-extension-worker.mjs [dist]

import { fork, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const READY_TIMEOUT_MS = 30_000
const WORKER_ENTRY = join('app.asar.unpacked', 'out', 'main', 'extension-worker.js')

/** The `resources` folder of every packaged app under a directory: the ones that hold an app.asar. */
export function findResources(dir) {
  const found = []
  const walk = (current, depth) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    if (entries.some((entry) => entry.name === 'app.asar' && entry.isFile())) {
      found.push(current)
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory() && depth < 6 && entry.name !== 'node_modules') walk(join(current, entry.name), depth + 1)
    }
  }
  walk(dir, 0)
  return found.sort()
}

/**
 * The app's own binary for a `resources` folder, or null when none is found: `Contents/MacOS/<name>` beside
 * `Contents/Resources` on a Mac, the one `.exe` that is not an installer helper on Windows, and on Linux the
 * executable file that has `chrome-sandbox` beside it.
 */
export function appBinary(resources) {
  const parent = dirname(resources)
  if (basename(resources) === 'Resources') {
    const macos = join(parent, 'MacOS')
    const names = safeList(macos)
    return names.length > 0 ? join(macos, names[0]) : null
  }
  const names = safeList(parent)
  const exe = names.find((name) => name.endsWith('.exe') && !/^(?:elevate|Uninstall)/iu.test(name))
  if (exe) return join(parent, exe)
  const helpers = new Set(['chrome-sandbox', 'chrome_crashpad_handler'])
  const linux = names.find((name) => {
    if (helpers.has(name) || name.includes('.')) return false
    const stat = statSync(join(parent, name))
    return stat.isFile() && (stat.mode & 0o111) !== 0
  })
  return linux ? join(parent, linux) : null
}

function safeList(dir) {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** Whether a packaged binary runs as Node on this machine. */
function runsAsNode(binary) {
  const result = spawnSync(binary, ['-e', 'process.exit(0)'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 20_000,
    stdio: 'ignore',
  })
  return result.status === 0
}

/** A small extension in a fresh folder: TypeScript as written, importing the SDK that the app lends. */
function writeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'smoke-extension-'))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'smoke-extension', private: true, type: 'module' }))
  writeFileSync(
    join(root, 'src', 'main.ts'),
    [
      "import { getModuleStorage, type MainHost } from '@builddog/extension-sdk'",
      "import { definePanel } from '@builddog/extension-sdk/surfaces'",
      '',
      'const started: { at: number } = { at: Date.now() }',
      '',
      'export function activate(studio: MainHost): void {',
      "  if (typeof getModuleStorage !== 'function') throw new Error('the lent SDK has no getModuleStorage')",
      "  if (typeof definePanel !== 'function') throw new Error('the lent SDK has no definePanel')",
      "  if (!studio || started.at <= 0) throw new Error('activate was handed no studio')",
      '}',
      '',
    ].join('\n'),
  )
  return root
}

/**
 * Fork the worker entry and wait for `ready`. Resolves to null when it came up, or to a sentence saying why it
 * did not, with what it wrote to stderr.
 */
export function startWorker({ entry, execPath, runAsNode, sdkRoot, extensionRoot, timeoutMs = READY_TIMEOUT_MS }) {
  return new Promise((done) => {
    const env = { ...process.env }
    if (runAsNode) env.ELECTRON_RUN_AS_NODE = '1'
    const child = fork(entry, [], {
      execPath,
      execArgv: [],
      env,
      serialization: 'advanced',
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    let stderr = ''
    child.stderr?.on('data', (chunk) => (stderr += chunk))
    child.stdout?.resume()
    let settled = false
    const finish = (problem) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      const said = stderr.trim()
      done(problem === null ? null : said ? `${problem}\n${said}` : problem)
    }
    const timer = setTimeout(() => finish(`the worker was not ready after ${timeoutMs / 1000} seconds.`), timeoutMs)
    child.on('error', (error) => finish(`the worker could not be forked: ${error.message}`))
    child.on('exit', (code, signal) => finish(`the worker exited while it started (code ${code}, signal ${signal}).`))
    child.on('message', (message) => {
      if (message?.t === 'ready') finish(null)
      else if (message?.t === 'fatal') finish(`the worker refused to start: ${message.error?.message ?? 'no reason given'}`)
    })
    child.send({
      t: 'init',
      extensionId: 'local.smoke',
      entryPath: join(extensionRoot, 'src', 'main.ts'),
      root: extensionRoot,
      verifiedFiles: {},
      supports: {},
      dataDir: { ok: true, path: join(extensionRoot, 'data') },
      services: {},
      provided: [],
      invocation: 'smoke',
      events: [],
      sdkRoot,
    })
  })
}

/** Run this script again under a packaged binary, which forks the worker itself. Null when the worker came up. */
function driveWith(binary, start) {
  const result = spawnSync(binary, [fileURLToPath(import.meta.url), '--drive', JSON.stringify(start)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: READY_TIMEOUT_MS + 30_000,
    encoding: 'utf8',
  })
  if (result.status === 0) return null
  const said = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  return said || `the app's binary exited with ${result.status ?? result.signal} and said nothing.`
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain && process.argv[2] === '--drive') {
  // Under the packaged binary: both ends of the worker's channel are this binary.
  const start = JSON.parse(process.argv[3])
  const problem = await startWorker({ ...start, execPath: process.execPath, runAsNode: true })
  if (problem !== null) process.stderr.write(`${problem}\n`)
  process.exit(problem === null ? 0 : 1)
} else if (isMain) {
  const dir = resolve(process.argv[2] ?? 'dist')
  const apps = findResources(dir)
  if (apps.length === 0) {
    process.stderr.write(`No packaged app under ${dir}; run electron-builder first.\n`)
    process.exit(1)
  }
  const extensionRoot = writeFixture()
  let failed = false
  for (const resources of apps) {
    const fromHere = relative(process.cwd(), resources)
    const name = fromHere && !fromHere.startsWith('..') ? fromHere : resources
    const entry = join(resources, WORKER_ENTRY)
    const sdkRoot = join(resources, 'extension-sdk-runtime')
    const missing = [entry, join(sdkRoot, 'package.json')].filter((path) => !existsSync(path))
    if (missing.length > 0) {
      failed = true
      process.stderr.write(`${name}: ${missing.map((path) => relative(resources, path)).join(' and ')} is not in the package.\n`)
      continue
    }
    const binary = appBinary(resources)
    const own = binary !== null && runsAsNode(binary)
    const problem = own
      ? driveWith(binary, { entry, sdkRoot, extensionRoot })
      : await startWorker({ entry, execPath: process.execPath, runAsNode: false, sdkRoot, extensionRoot })
    const ranWith = own
      ? "the app's own binary"
      : `this script's Node ${process.version} (the app's binary ${binary ? 'does not run on this machine' : 'was not found'})`
    if (problem === null) {
      process.stdout.write(`${name}: an extension's worker started, run with ${ranWith}.\n`)
    } else {
      failed = true
      process.stderr.write(`${name}: an extension's worker did not start, run with ${ranWith}: ${problem}\n`)
    }
  }
  rmSync(extensionRoot, { recursive: true, force: true })
  process.exit(failed ? 1 : 0)
}

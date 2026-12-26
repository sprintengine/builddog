import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, test, vi } from 'vitest'

import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'

// Installs run for real here, against installers that this file writes on a
// PATH and a home folder of its own, because what goes wrong is in the shell,
// the exit code and the PATH, which a stand-in for the process would leave out.

const world = mkdtempSync(join(tmpdir(), 'builddog-install-'))
const home = join(world, 'home')
const bin = join(world, 'bin')
const shims = join(world, 'shims')
const own = vi.hoisted(() => ({ npm: false }))

vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: () => process.env.HOME,
}))
vi.mock('./managed-runtime', async (original) => ({
  ...(await original<typeof import('./managed-runtime')>()),
  ensureManagedRuntimeShims: () => (own.npm ? { shimDir: shims, prefixBinDir: join(world, 'own-bin') } : null),
}))

const { cliInstallMethods, detectCliAfterInstall, installCli, invalidateLoginShellPath } =
  await import('./cli-runtime-install')

function program(folder: string, name: string, body: string): void {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, name), `#!/bin/sh\n${body}\n`)
  chmodSync(join(folder, name), 0o755)
}

const before = { HOME: process.env.HOME, PATH: process.env.PATH, SHELL: process.env.SHELL }

beforeEach(() => {
  for (const folder of [home, bin, shims]) {
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
  }
  own.npm = false
  // The shell that is asked for the person's PATH answers with this one.
  program(world, 'zsh', `PATH="${bin}:/usr/bin:/bin"; export PATH; shift; exec /bin/sh -c "$@"`)
  process.env.HOME = home
  process.env.PATH = `${bin}:/usr/bin:/bin`
  process.env.SHELL = join(world, 'zsh')
  invalidateLoginShellPath()
  __resetPluginRegistryForTest()
  const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
  __setPluginRegistryForTest(registry, registry.loadSync())
})

afterAll(() => {
  Object.assign(process.env, before)
  __resetPluginRegistryForTest()
  rmSync(world, { recursive: true, force: true })
})

const onPosix = test.skipIf(process.platform === 'win32')
const official = { cli: 'claude-code', methodId: 'official' } as const
const npm = { cli: 'claude-code', methodId: 'npm' } as const

onPosix('a download that fails is said, although the shell behind it ended well', async () => {
  program(bin, 'curl', 'echo "curl: (6) Could not resolve host: claude.ai" >&2; exit 6')
  const result = await installCli(official, undefined)
  assert.equal(result.installed, false)
  assert.equal(result.problem, 'no_connection')
  assert.match(result.log, /Could not resolve host/)
})

onPosix('a program that lands in a folder off the PATH is found, with the path to keep', async () => {
  const script = `mkdir -p "$HOME/.local/bin"; printf '#!/bin/sh\\necho 2.1.0\\n' > "$HOME/.local/bin/claude"; chmod +x "$HOME/.local/bin/claude"`
  writeFileSync(join(world, 'install.sh'), script)
  program(bin, 'curl', `cat ${join(world, 'install.sh')}`)
  const result = await installCli(official, undefined)
  assert.deepEqual([result.ok, result.version, result.resolvedPath], [true, '2.1.0', join(home, '.local/bin/claude')])
})

onPosix('an installer that ends well and leaves nothing is not called an install', async () => {
  program(bin, 'curl', 'echo "echo All done"')
  const result = await installCli(official, undefined)
  assert.deepEqual([result.installed, result.problem], [false, 'not_found_after'])
})

onPosix('a program that does not start is not called installed', async () => {
  program(
    bin,
    'npm',
    `printf '#!/bin/sh\\necho "SyntaxError: Unexpected token ?" >&2; exit 1\\n' > ${bin}/claude; chmod +x ${bin}/claude`,
  )
  const result = await installCli(npm, undefined)
  assert.deepEqual([result.installed, result.problem], [false, 'old_node'])
  assert.match(result.log, /Unexpected token/)
})

onPosix('looking again finds what the person installed off the PATH, and says when it does not start', async () => {
  const folder = join(home, '.local', 'bin')
  program(folder, 'claude', 'echo "SyntaxError: Unexpected token ?" >&2; exit 1')
  const broken = await detectCliAfterInstall('claude-code')
  assert.deepEqual([broken.installed, broken.doesNotStart], [false, true])
  program(folder, 'claude', 'echo 2.1.0')
  const works = await detectCliAfterInstall('claude-code')
  assert.deepEqual([works.installed, works.version, works.resolvedPath], [true, '2.1.0', join(folder, 'claude')])
})

onPosix('an npm that may not write its folder is followed by the app’s own', async () => {
  own.npm = true
  program(bin, 'npm', 'echo "npm error code EACCES" >&2; exit 243')
  program(shims, 'npm', `printf '#!/bin/sh\\necho 2.1.0\\n' > ${bin}/claude; chmod +x ${bin}/claude`)
  const result = await installCli(npm, undefined)
  assert.equal(result.ok, true)
  assert.match(result.log, /EACCES[\s\S]*own copy of npm/)
})

onPosix('an install that is stopped ends at once, with everything that it started', async () => {
  const pid = join(world, 'pid')
  rmSync(pid, { force: true })
  program(bin, 'npm', `sleep 60 & echo $! > ${pid}; echo Downloading; wait`)
  const stop = new AbortController()
  const result = await installCli(npm, undefined, (chunk) => chunk.includes('Downloading') && stop.abort(), {
    signal: stop.signal,
  })
  assert.deepEqual([result.cancelled, result.installed, result.error], [true, false, null])
  assert.ok(existsSync(pid))
  const child = Number(readFileSync(pid, 'utf8'))
  await vi.waitFor(() => assert.equal(alive(child), false))
})

/** Whether a process still runs. One that ended and waits to be collected does not. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return !/^State:\s+Z/m.test(process.platform === 'linux' ? readFileSync(`/proc/${pid}/status`, 'utf8') : '')
  } catch {
    return false
  }
}

onPosix('an install that never ends is stopped at its deadline', async () => {
  program(bin, 'npm', 'sleep 60')
  const result = await installCli(npm, undefined, undefined, { timeoutMs: 300 })
  assert.equal(result.problem, 'timed_out')
})

onPosix('an installer’s tool counts as here when only the person’s own shell has it', async () => {
  rmSync(bin, { recursive: true })
  const elsewhere = join(world, 'elsewhere')
  program(elsewhere, 'npm', 'exit 0')
  program(world, 'zsh', `PATH="${elsewhere}:/usr/bin:/bin"; export PATH; shift; exec /bin/sh -c "$@"`)
  process.env.PATH = '/nowhere'
  invalidateLoginShellPath()
  const method = (await cliInstallMethods('claude-code')).find((each) => each.id === 'npm')
  assert.equal(method?.available, true)
})

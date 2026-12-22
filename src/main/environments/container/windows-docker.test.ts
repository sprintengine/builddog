import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterAll, expect, test } from 'vitest'

import type { WslRunner } from '../../hosts/wsl-runner'
import type { WslStdioProcess } from '../../hosts/wsl-process'
import { runOnHost, wslHostRunner } from './docker-host'
import { shellDocker } from './docker-driver'
import { removeStandIns, standInDocker, type StandInAnswer } from './__fixtures__/docker-exe-stand-in'
import {
  distrosToAsk,
  findDockerDesktop,
  findDockerExe,
  windowsDockerStatus,
  type WindowsDockerProbe,
  type WslDistroNow,
} from './windows-docker'

// Finding Docker on a Windows PC, and running scripts in a WSL distribution.
// A plain `sh` stands in for `wsl.exe`, as the WSL server's tests do: each
// distribution is a folder whose `bin` holds the `docker` that it has.

const root = mkdtempSync(join(tmpdir(), 'se-windows-docker-'))
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  removeStandIns()
})

// The only commands that a stand-in distribution has besides its own `docker`:
// those that the scripts here run. Its PATH is its `bin` and this folder, and
// never the system's, so a real `docker` on the machine (a CI runner has one in
// /usr/bin) can never answer for it.
const tools = join(root, 'tools')
mkdirSync(tools)
for (const tool of ['uname', 'sleep', 'cat']) {
  const found = ['/usr/bin', '/bin'].map((dir) => join(dir, tool)).find((path) => existsSync(path))
  if (!found) throw new Error(`The tests need ${tool}, and it is not in /usr/bin or /bin.`)
  symlinkSync(found, join(tools, tool))
}

const REAL_DOCKER = [
  '#!/bin/sh',
  'case "$1" in',
  '  version) echo 29.1.3 ;;',
  '  context) echo default ;;',
  '  *) exit 1 ;;',
  'esac',
].join('\n')

// Docker Desktop's stand-in, in a distribution whose integration is off: a sentence, not an answer.
const stub = (code: number) =>
  [
    '#!/bin/sh',
    `echo "The command 'docker' could not be found in this WSL 2 distro."`,
    'echo "We recommend to activate the WSL integration in Docker Desktop settings."',
    `exit ${code}`,
  ].join('\n')

/** A distribution: a home with `bin/docker` in it, or none. */
function distro(name: string, docker: string | null): string {
  const home = join(root, name)
  mkdirSync(join(home, 'bin'), { recursive: true })
  if (docker !== null) {
    writeFileSync(join(home, 'bin', 'docker'), docker)
    chmodSync(join(home, 'bin', 'docker'), 0o755)
  }
  return home
}

/**
 * `wsl.exe -d <distro> --cd ~ --exec sh -s`, with a plain `sh` in that
 * distribution's home. Its kill ends the whole group, as the real runner's
 * ends the process tree, so a `docker` that hangs goes with it.
 */
function shRunner(
  homes: Record<string, string>,
  spawned: string[] = [],
  options: Array<{ utf8?: boolean } | undefined> = [],
): WslRunner {
  return {
    spawnShell: (name, given) => {
      spawned.push(name)
      options.push(given)
      const home = homes[name]!
      const child = spawn('/bin/sh', ['-s'], {
        cwd: home,
        env: { PATH: `${join(home, 'bin')}:${tools}`, HOME: home },
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      })
      child.kill = () => {
        try {
          process.kill(-child.pid!, 'SIGKILL')
        } catch {
          // Gone already.
        }
        return true
      }
      return child as unknown as WslStdioProcess
    },
    runScript: () => Promise.reject(new Error('not used')),
    runExec: () => Promise.reject(new Error('not used')),
  }
}

function probe(options: {
  exe?: string | null
  /** What the stand-in docker.exe answers; by default it does not answer. */
  exeSays?: StandInAnswer[]
  distros: WslDistroNow[] | string[] | null
  runner: WslRunner
  exeAsked?: string[][]
  desktopInstalled?: boolean
}): WindowsDockerProbe {
  const exe = standInDocker(options.exeSays ?? [{ when: 'version', stderr: 'not running\n', code: 1 }])
  return {
    dockerExe: async () => options.exe ?? null,
    exeStatus: async (input, timeoutMs) => {
      try {
        return await exe.driver.status(input, { timeoutMs })
      } finally {
        options.exeAsked?.push(...exe.args())
      }
    },
    dockerDesktopInstalled: async () => options.desktopInstalled ?? false,
    // A bare name is a distribution that is running now.
    distros: async () =>
      options.distros?.map((each) =>
        typeof each === 'string' ? { name: each, isDefault: false, running: true } : each,
      ) ?? null,
    statusInDistro: (name, input, timeoutMs) =>
      shellDocker(wslHostRunner(name, options.runner)).status(input, { timeoutMs }),
  }
}

const ask = (from: WindowsDockerProbe, more: { timeoutMs?: number; lastAnswered?: string } = {}) =>
  windowsDockerStatus(from, {
    image: 'builddog-agent:abc123',
    context: null,
    where: 'this PC',
    timeoutMs: 10_000,
    ...more,
  })

test('Docker on Windows that answers is found first, and wins over a distribution whose Docker answers too', async () => {
  const spawned: string[] = []
  const exeAsked: string[][] = []
  const status = await ask(
    probe({
      exe: 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
      exeSays: [
        { when: 'version', stdout: '29.1.3 linux\r\n' },
        { when: 'context show', stdout: 'desktop-linux\r\n' },
        { when: 'image inspect', code: 1 },
      ],
      distros: ['Ubuntu'],
      runner: shRunner({ Ubuntu: distro('ubuntu-unasked', REAL_DOCKER) }, spawned),
      exeAsked,
    }),
  )
  expect(exeAsked[0]).toEqual(['version', '--format', '{{.Server.Version}} {{.Server.Os}}'])
  expect(spawned).toEqual([])
  expect(status).toMatchObject({
    state: 'ready',
    version: '29.1.3',
    context: 'desktop-linux',
    dockerOnWindows: true,
    imageReady: false,
  })
  expect(status.words).toBe('Docker 29.1.3 is running on this PC.')
  expect(status.wslDistro).toBeUndefined()
})

test('Docker on Windows set to Windows containers is not ready, and says that it needs Linux containers', async () => {
  const status = await ask(
    probe({
      exe: 'C:\\docker.exe',
      exeSays: [{ when: 'version', stdout: '29.1.3 windows\n' }],
      distros: [],
      runner: shRunner({}),
    }),
  )
  expect(status.state).toBe('unusable')
  expect(status.words).toMatch(/Docker on this PC is set to Windows containers, but BuildDog needs/u)
})

test("Docker Desktop's stand-in is no answer, and the first distribution whose Docker answers is the one used", async () => {
  const spawned: string[] = []
  const status = await ask(
    probe({
      // Docker Desktop is installed and stopped: its docker.exe does not answer.
      exe: 'C:\\docker.exe',
      distros: ['Ubuntu', 'Debian', 'Alpine'],
      runner: shRunner(
        {
          Ubuntu: distro('ubuntu', stub(1)),
          // One that exits 0 all the same is no answer either: only one word is.
          Debian: distro('debian', stub(0)),
          Alpine: distro('alpine', REAL_DOCKER),
        },
        spawned,
      ),
    }),
  )
  expect(spawned).toEqual(['Ubuntu', 'Debian', 'Alpine'])
  expect(status).toMatchObject({ state: 'ready', version: '29.1.3', wslDistro: 'Alpine', imageReady: false })
  expect(status.words).toBe('Docker 29.1.3 is running on this PC.')
  // What to offer this PC is Windows's to say, not the distribution's system.
  expect(status.os).toBeUndefined()
})

test('with nothing that answers, the place says whether Docker is there at all', async () => {
  const stopped = await ask(probe({ exe: 'C:\\docker.exe', distros: [], runner: shRunner({}) }))
  expect(stopped).toMatchObject({
    state: 'not-running',
    words: 'Docker is installed on this PC, but it is not running.',
  })

  const inDistro = await ask(
    probe({ distros: ['Ubuntu'], runner: shRunner({ Ubuntu: distro('ubuntu-stopped', stub(1)) }) }),
  )
  expect(inDistro.state).toBe('not-running')

  const none = await ask(probe({ distros: ['Ubuntu'], runner: shRunner({ Ubuntu: distro('ubuntu-bare', null) }) }))
  expect(none).toMatchObject({ state: 'missing', words: "Couldn't find Docker on this PC." })
  // Windows's own system, so that the row links to Docker's installers, and never a distribution's.
  expect(none.os).toBe('Windows_NT')

  const noWsl = await ask(probe({ distros: null, runner: shRunner({}) }))
  expect(noWsl.state).toBe('missing')
})

test('with nothing that answers and Docker Desktop installed, the place offers to start it', async () => {
  const status = await ask(
    probe({
      exe: 'C:\\docker.exe',
      distros: ['Ubuntu'],
      runner: shRunner({ Ubuntu: distro('ubuntu-desktop-off', stub(1)) }),
      desktopInstalled: true,
    }),
  )
  expect(status).toMatchObject({ state: 'stopped', canStart: 'docker-desktop' })
  expect(status.words).toMatch(/^Docker Desktop is installed on this PC but is not running/u)
})

test('a build from source that calls itself dev is an answer', async () => {
  const status = await ask(
    probe({
      distros: ['Ubuntu'],
      runner: shRunner({ Ubuntu: distro('ubuntu-dev', REAL_DOCKER.replace('29.1.3', 'dev')) }),
    }),
  )
  expect(status).toMatchObject({ state: 'ready', version: 'dev', wslDistro: 'Ubuntu' })
})

test("the running distributions are asked first, then the last one that answered and the default, and never Docker Desktop's own", () => {
  const listed: WslDistroNow[] = [
    { name: 'docker-desktop', isDefault: false, running: true },
    { name: 'Fedora', isDefault: false, running: false },
    { name: 'Debian', isDefault: false, running: false },
    { name: 'Alpine', isDefault: false, running: true },
    { name: 'docker-desktop-data', isDefault: false, running: true },
    { name: 'Ubuntu', isDefault: true, running: false },
  ]
  expect(distrosToAsk(listed, 'Debian')).toEqual(['Alpine', 'Debian', 'Ubuntu'])
  // Fedora is stopped, and neither the default nor the last that answered, so it is never booted.
  expect(distrosToAsk(listed)).toEqual(['Alpine', 'Ubuntu'])
  // A last answer that is no longer installed is not asked.
  expect(distrosToAsk(listed, 'Kali')).toEqual(['Alpine', 'Ubuntu'])
})

test('a stopped distribution that is neither the default nor the last that answered is not booted', async () => {
  const spawned: string[] = []
  const status = await ask(
    probe({
      distros: [
        { name: 'Ubuntu', isDefault: true, running: false },
        { name: 'Fedora', isDefault: false, running: false },
      ],
      runner: shRunner({ Ubuntu: distro('ubuntu-none', null), Fedora: distro('fedora', REAL_DOCKER) }, spawned),
    }),
  )
  expect(spawned).toEqual(['Ubuntu'])
  expect(status.state).toBe('missing')
})

test('the whole round of distributions has one time limit', async () => {
  const spawned: string[] = []
  const started = Date.now()
  const status = await ask(
    probe({
      distros: ['Ubuntu', 'Debian'],
      runner: shRunner(
        { Ubuntu: distro('ubuntu-hangs', '#!/bin/sh\nsleep 30\n'), Debian: distro('debian-late', REAL_DOCKER) },
        spawned,
      ),
    }),
    { timeoutMs: 1_000 },
  )
  // Ubuntu used up the time, so Debian was never asked.
  expect(spawned).toEqual(['Ubuntu'])
  expect(status.state).not.toBe('ready')
  expect(Date.now() - started).toBeLessThan(10_000)
})

test('Docker Desktop is found where it was installed, for every user or for one', async () => {
  const forEveryone = win32.join('C:\\Program Files', 'Docker', 'Docker')
  const forOne = win32.join('C:\\Users\\dev\\AppData\\Local', 'Programs', 'DockerDesktop')
  const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local', PATH: 'C:\\Windows' }
  const installed = (folder: string) => {
    const files = new Set([
      win32.join(folder, 'Docker Desktop.exe'),
      win32.join(folder, 'resources', 'bin', 'docker.exe'),
    ])
    return async (path: string) => files.has(path)
  }
  expect(await findDockerDesktop(env, installed(forEveryone))).toBe(win32.join(forEveryone, 'Docker Desktop.exe'))
  expect(await findDockerExe(env, installed(forEveryone))).toBe(
    win32.join(forEveryone, 'resources', 'bin', 'docker.exe'),
  )
  expect(await findDockerDesktop(env, installed(forOne))).toBe(win32.join(forOne, 'Docker Desktop.exe'))
  expect(await findDockerExe(env, installed(forOne))).toBe(win32.join(forOne, 'resources', 'bin', 'docker.exe'))
  expect(await findDockerDesktop(env, async () => false)).toBeNull()
})

test("docker.exe is looked for on PATH, then in Docker Desktop's install folder", async () => {
  const files = new Set([
    win32.join('C:\\Tools', 'docker.exe'),
    win32.join('D:\\Apps', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'),
  ])
  const isFile = async (path: string) => files.has(path)
  expect(await findDockerExe({ PATH: 'C:\\Windows;C:\\Tools', ProgramFiles: 'D:\\Apps' }, isFile)).toBe(
    'C:\\Tools\\docker.exe',
  )
  expect(await findDockerExe({ Path: 'C:\\Windows', ProgramFiles: 'D:\\Apps' }, isFile)).toBe(
    'D:\\Apps\\Docker\\Docker\\resources\\bin\\docker.exe',
  )
  expect(await findDockerExe({ PATH: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' }, isFile)).toBeNull()
})

test('the WSL runner sends the script whole on stdin, so quotes and dollars arrive as written', async () => {
  const home = distro('quoting', null)
  const options: Array<{ utf8?: boolean } | undefined> = []
  const result = await runOnHost(
    wslHostRunner('Ubuntu', shRunner({ Ubuntu: home }, [], options)),
    ['x="it\'s $HOME"', 'printf \'%s\\n\' "$x" "a b"', 'exit 3'].join('\n'),
    { timeoutMs: 10_000 },
  )
  expect(result).toEqual({ code: 3, stdout: `it's ${home}\na b\n`, stderr: '' })
  // wsl.exe is asked to say its own errors in UTF-8.
  expect(options).toEqual([{ utf8: true }])
})

test('the WSL runner holds what the caller writes until the script says that it has read itself', async () => {
  // As the chat's exec channel does: a marker, then a command that reads the rest of stdin.
  const result = await runOnHost(
    wslHostRunner('Ubuntu', shRunner({ Ubuntu: distro('held', null) })),
    ['echo @@READY', 'exec cat'].join('\n'),
    { timeoutMs: 10_000, holdUntil: '@@READY', input: 'for the command it became\n' },
  )
  expect(result).toEqual({ code: 0, stdout: '@@READY\nfor the command it became\n', stderr: '' })
})

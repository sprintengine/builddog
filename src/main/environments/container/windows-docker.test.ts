import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterAll, expect, test } from 'vitest'

import type { WslRunner } from '../../hosts/wsl-runner'
import type { WslStdioProcess } from '../../hosts/wsl-process'
import type { RunOutcome } from '../../process-run'
import { runOnHost, wslHostRunner } from './docker-host'
import { distrosToAsk, findDockerExe, windowsDockerStatus, type WindowsDockerProbe } from './windows-docker'

// Finding Docker on a Windows PC, and running scripts in a WSL distribution.
// A plain `sh` stands in for `wsl.exe`, as the WSL server's tests do: each
// distribution is a folder whose `bin` holds the `docker` that it has.

const root = mkdtempSync(join(tmpdir(), 'se-windows-docker-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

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

/** `wsl.exe -d <distro> --cd ~ --exec sh -s`, with a plain `sh` in that distribution's home. */
function shRunner(homes: Record<string, string>, spawned: string[] = []): WslRunner {
  return {
    spawnShell: (name) => {
      spawned.push(name)
      const home = homes[name]!
      return spawn('sh', ['-s'], {
        cwd: home,
        env: { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home },
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as unknown as WslStdioProcess
    },
    runScript: () => Promise.reject(new Error('not used')),
    runExec: () => Promise.reject(new Error('not used')),
  }
}

function probe(options: {
  exe?: string | null
  exeSays?: RunOutcome
  distros: string[] | null
  runner: WslRunner
  exeAsked?: string[][]
}): WindowsDockerProbe {
  return {
    dockerExe: async () => options.exe ?? null,
    runDockerExe: async (_file, args) => {
      options.exeAsked?.push([...args])
      return options.exeSays ?? { code: 1, stdout: '', stderr: 'not running', timedOut: false }
    },
    distros: async () => options.distros,
    runInDistro: (name, script, timeoutMs) => runOnHost(wslHostRunner(name, options.runner), script, { timeoutMs }),
  }
}

const ask = (from: WindowsDockerProbe) =>
  windowsDockerStatus(from, {
    image: 'sprintengine-studio-agent:abc123',
    context: null,
    where: 'this PC',
    timeoutMs: 10_000,
  })

test('Docker on Windows that answers is found first, and this build says that it cannot drive it yet', async () => {
  const spawned: string[] = []
  const exeAsked: string[][] = []
  const status = await ask(
    probe({
      exe: 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
      exeSays: { code: 0, stdout: '29.1.3 linux\r\n', stderr: '', timedOut: false },
      distros: ['Ubuntu'],
      runner: shRunner({ Ubuntu: distro('ubuntu-unasked', REAL_DOCKER) }, spawned),
      exeAsked,
    }),
  )
  expect(exeAsked).toEqual([['version', '--format', '{{.Server.Version}} {{.Server.Os}}']])
  expect(spawned).toEqual([])
  expect(status.state).toBe('unusable')
  expect(status.words).toMatch(/Docker 29\.1\.3 is running on Windows, but this build of BuildDog cannot drive/u)
  expect(status.wslDistro).toBeUndefined()
})

test('Docker on Windows set to Windows containers is not ready, and says that it needs Linux containers', async () => {
  const status = await ask(
    probe({
      exe: 'C:\\docker.exe',
      exeSays: { code: 0, stdout: '29.1.3 windows\n', stderr: '', timedOut: false },
      distros: [],
      runner: shRunner({}),
    }),
  )
  expect(status.state).toBe('unusable')
  expect(status.words).toMatch(/needs Linux containers/u)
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
          // One that exits 0 all the same is no answer either: only a version is.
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
  expect(none).toMatchObject({ state: 'missing', words: 'Docker was not found on this PC.' })
  expect(none.os).toBeUndefined()

  const noWsl = await ask(probe({ distros: null, runner: shRunner({}) }))
  expect(noWsl.state).toBe('missing')
})

test("the distributions are asked with the default first, and never Docker Desktop's own", () => {
  expect(
    distrosToAsk([
      { name: 'docker-desktop', isDefault: false },
      { name: 'Debian', isDefault: false },
      { name: 'docker-desktop-data', isDefault: false },
      { name: 'Ubuntu', isDefault: true },
    ]),
  ).toEqual(['Ubuntu', 'Debian'])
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
  const result = await runOnHost(
    wslHostRunner('Ubuntu', shRunner({ Ubuntu: home })),
    ['x="it\'s $HOME"', 'printf \'%s\\n\' "$x" "a b"', 'exit 3'].join('\n'),
    { timeoutMs: 10_000 },
  )
  expect(result).toEqual({ code: 3, stdout: `it's ${home}\na b\n`, stderr: '' })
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

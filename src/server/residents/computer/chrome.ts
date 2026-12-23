import { execFile, spawn } from 'node:child_process'
import { mkdir, readFile, readlink, rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { copy } from '../../../shared/copy'
import { connectCdp, type Cdp } from './cdp'

// The one headless Chrome of the agents' container, as a process: started on
// the profile that holds every login, reached on loopback alone, and closed in
// the way that makes it write its cookies.

export type Chrome = {
  /** The DevTools port, on loopback. */
  port: number
  cdp: Cdp
  /** Settles once the process has gone, whatever ended it. */
  exited: Promise<void>
  /** Ask it to close, and wait until it has gone. */
  close(): Promise<void>
}

const START_LIMIT_MS = 30_000
/** Chrome writes its cookies as it closes, so it is given time before it is killed. */
const CLOSE_LIMIT_MS = 10_000
const KILL_LIMIT_MS = 3_000

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const within = (work: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: NodeJS.Timeout
  return Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function commandLineOf(pid: number): Promise<string> {
  try {
    if (process.platform === 'linux') return (await readFile(`/proc/${pid}/cmdline`, 'utf8')).replaceAll('\0', ' ')
    return (await promisify(execFile)('ps', ['-o', 'command=', '-p', String(pid)])).stdout
  } catch {
    return ''
  }
}

/**
 * End a Chrome that a server which crashed left running on this profile, since
 * two on one profile damage it. `SingletonLock` names it as `<host>-<pid>`. A
 * container keeps its host name across a restart and gives the numbers out
 * again, so the process is only ended when its command line names the profile.
 */
async function endLeftoverChrome(profile: string): Promise<void> {
  let owner: string
  try {
    owner = await readlink(join(profile, 'SingletonLock'))
  } catch {
    return
  }
  const pid = Number(owner.slice(owner.lastIndexOf('-') + 1))
  if (!owner.startsWith(`${hostname()}-`) || !Number.isInteger(pid) || pid <= 1) return
  const running = async () => (await commandLineOf(pid)).includes(`--user-data-dir=${profile}`)
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (!(await running())) return
    try {
      process.kill(pid, signal)
    } catch {
      return
    }
    for (let waited = 0; waited < KILL_LIMIT_MS && (await running()); waited += 100) await pause(100)
  }
}

export async function startChrome(input: { binary: string; profile: string }): Promise<Chrome> {
  const { binary, profile } = input
  await mkdir(profile, { recursive: true, mode: 0o700 })
  await endLeftoverChrome(profile)
  // Left by a Chrome that did not close, for example in a container that was
  // killed: a new one would take the profile to be in use and refuse to start.
  for (const stale of ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'DevToolsActivePort'])
    await rm(join(profile, stale), { force: true })

  const child = spawn(
    binary,
    [
      '--headless=new',
      // The container drops the privileges that Chrome's own sandbox needs, and is the wall around it instead.
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--window-size=1280,900',
      '--no-first-run',
      '--no-default-browser-check',
      '--password-store=basic',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let said = ''
  child.stderr.on('data', (chunk: Buffer) => {
    said = `${said}${chunk.toString('utf8')}`.slice(-2_000)
  })
  let gone = false
  const exited = new Promise<void>((resolve) => {
    const end = () => {
      gone = true
      resolve()
    }
    child.once('exit', end)
    child.once('error', (error) => {
      said = error.message
      end()
    })
  })
  const end = async () => {
    if (await within(exited, 0)) return
    child.kill('SIGTERM')
    if (await within(exited, KILL_LIMIT_MS)) return
    child.kill('SIGKILL')
    await within(exited, KILL_LIMIT_MS)
  }

  try {
    const deadline = Date.now() + START_LIMIT_MS
    for (;;) {
      if (gone) throw new Error(said.trim().split('\n').at(-1) || copy.server.residentsComputer.chromeStopped)
      if (Date.now() > deadline) throw new Error(copy.server.residentsComputer.chromeWasSlow)
      // Chrome writes the port that it chose, and the path of its own socket, on two lines.
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')
      if (port && path) {
        const cdp = await connectCdp(`ws://127.0.0.1:${port}${path}`)
        return {
          port: Number(port),
          cdp,
          exited,
          async close() {
            void cdp.send('Browser.close').catch(() => undefined)
            if (!(await within(exited, CLOSE_LIMIT_MS))) await end()
          },
        }
      }
      await pause(50)
    }
  } catch (error) {
    await end()
    throw error
  }
}

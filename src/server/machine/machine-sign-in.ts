import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'

import { cliForConversationProvider, conversationClis } from '../../shared/conversation-harness'
import { copy } from '../../shared/copy'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { localAgentConfigContext, prepareAgentConfigLaunchEnv } from '../platform/agent-config-dirs'
import { cliSpawnTarget } from '../../main/providers/cli-child-process'

// Signing a chat's CLI in on the server's own machine, with no terminal
// (decision R34; phase 8): the CLI's own login runs here as a plain child,
// and what it prints is read for the link to open, the one-time code to type
// there, and whether it waits for a code pasted back. The client shows that
// in a dialog, opens the link in its own browser, sends a pasted code back,
// and hears when the login has finished.
//
// Each flow was read from the CLI's own output with no terminal attached:
//
//   codex login --device-auth   a link and a one-time code; finishes on its own
//   cursor-agent login          a link (NO_OPEN_BROWSER keeps it from opening a
//                               browser here); finishes on its own
//   claude auth login           a link, then "Paste code here if prompted >":
//                               the code the browser shows is pasted back
//   grok login --device-auth    a link and a one-time code; finishes on its own
//   kimi login                  a link and a one-time code; finishes on its own
//   muse login                  a link and a one-time code; finishes on its own
//   gh auth login --web         a one-time code, then the link; finishes on its own
//                               (GitHub, for git and pull requests in a container)
//   glab auth login --device    "First copy your one-time code: …", then the link;
//                               finishes on its own (GitLab, for first-run setup)
//   tea login add --oauth       opens the browser itself and prints the link too;
//                               finishes on its own within a minute (Gitea,
//                               Forgejo and Codeberg, for first-run setup)
//
// A CLI with none of these (opencode's provider picker, an API-key CLI) is not
// here: the client tells the person the command to run once over SSH.

/** GitHub's sign-in, for git and pull requests on a machine: not a chat's CLI, so named on its own. */
export const GITHUB_SIGN_IN = 'github'

export type SignInFlow = {
  /** What is signed in to, in words. */
  name: string
  /** The command's name on PATH. */
  binary: string
  args: readonly string[]
  env?: Readonly<Record<string, string>>
  kind: 'device-code' | 'browser' | 'paste'
  /**
   * The CLI's own question of whether it is signed in, which exits 0 when it
   * is, and prints `signedIn` too where that is given. A sign-in finds out
   * first and is done at once for a runtime that is signed in already. Absent
   * for a CLI that has no such question.
   */
  status?: { args: readonly string[]; signedIn?: RegExp }
  /** How the one-time code looks, where it is not GitHub's `ABCD-1234`. */
  code?: RegExp
}

/** GitLab's sign-in, for first-run setup's clone step. */
export const GITLAB_SIGN_IN = 'gitlab'
/** Gitea's, Forgejo's and Codeberg's, through `tea`; `gitea:<host>` signs in to a server of the person's own. */
export const GITEA_SIGN_IN = 'gitea'
const GITEA_DEFAULT_HOST = 'codeberg.org'
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/u

/** The `tea` sign-in for one server, by its host name alone, or null when it is not one. */
export function giteaSignInFlow(host: string): SignInFlow | null {
  const name = host.trim().toLowerCase()
  if (!HOST.test(name)) return null
  return {
    name: copy.setup.clone.giteaName,
    binary: 'tea',
    // `--git-credentials` makes tea git's credential helper for the server, so a clone needs no token here.
    args: ['login', 'add', '--oauth', '--url', `https://${name}`, '--name', name, '--git-credentials'],
    kind: 'browser',
  }
}

// not-copy-block: A table of the command-line tools that sign in here, whose names are product names and not words.
export const SIGN_IN_FLOWS: Readonly<Record<string, SignInFlow>> = {
  codex: {
    name: 'Codex',
    binary: 'codex',
    args: ['login', '--device-auth'],
    kind: 'device-code',
    status: { args: ['login', 'status'] },
  },
  cursor: {
    name: 'Cursor',
    binary: 'cursor-agent',
    args: ['login'],
    env: { NO_OPEN_BROWSER: '1' },
    kind: 'browser',
    status: { args: ['status'], signedIn: /^\W*logged in as/imu },
  },
  'claude-code': {
    name: 'Claude Code',
    binary: 'claude',
    args: ['auth', 'login'],
    kind: 'paste',
    status: { args: ['auth', 'status'] },
  },
  grok: { name: 'Grok', binary: 'grok', args: ['login', '--device-auth'], kind: 'device-code' },
  'kimi-code': { name: 'Kimi Code', binary: 'kimi', args: ['login'], kind: 'device-code' },
  muse: { name: 'Muse', binary: 'muse', args: ['login'], kind: 'device-code' },
  [GITHUB_SIGN_IN]: {
    name: 'GitHub',
    binary: 'gh',
    args: ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'],
    kind: 'device-code',
  },
  [GITLAB_SIGN_IN]: {
    name: 'GitLab',
    binary: 'glab',
    // The credential helper lets git clone with glab's sign-in, so no token is handed to git here.
    args: [
      'auth',
      'login',
      '--hostname',
      'gitlab.com',
      '--device',
      '--git-protocol',
      'https',
      '--setup-git-credential-helper',
    ],
    kind: 'device-code',
    code: /(?<=one-time code:\s*)[A-Za-z0-9-]{4,16}/u,
  },
}

/** The flow a sign-in names: one in the table, or `gitea:<host>` for a server of the person's own. */
function signInFlow(cli: string): SignInFlow | null {
  if (Object.hasOwn(SIGN_IN_FLOWS, cli)) return SIGN_IN_FLOWS[cli]
  if (cli === GITEA_SIGN_IN) return giteaSignInFlow(GITEA_DEFAULT_HOST)
  if (cli.startsWith(`${GITEA_SIGN_IN}:`)) return giteaSignInFlow(cli.slice(GITEA_SIGN_IN.length + 1))
  return null
}

/**
 * The flow a sign-in names: a CLI's id or GitHub's (`SIGN_IN_FLOWS`), else a
 * chat's provider, whose CLI it is. Null when neither has one.
 */
export function signInCli(name: string): string | null {
  // A CLI by its own id: one with a flow here, or a chat's CLI that has none (told its command).
  if (signInFlow(name) || conversationClis().includes(name)) return name
  return cliForConversationProvider(name)
}

export type SignInStarted =
  | { ok: true; id: string; url: string; code: string | null; paste: boolean; signedIn?: boolean }
  | { ok: false; message: string }

export type SignInDone = { ok: true } | { ok: false; message: string }

// OSC 8 hyperlinks and colour codes: the link is read from the text between them.
const ESCAPES = /\u001b\]8;;[^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-9;]*[A-Za-z]/gu
const URL = /https:\/\/[^\s"'<>\u001b]+/u
const DEVICE_CODE = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/u
const PASTE_PROMPT = /paste (the )?code/iu
const START_TIMEOUT_MS = 30_000
const SIGN_IN_TIMEOUT_MS = 15 * 60_000

/** The link, code and paste prompt in what a login has printed so far. */
export function readSignInOutput(
  text: string,
  codePattern: RegExp = DEVICE_CODE,
): { url: string | null; code: string | null; paste: boolean } {
  const plain = text.replace(ESCAPES, '')
  const url = URL.exec(plain)?.[0]?.replace(/[).,]+$/u, '') ?? null
  const afterUrl = url ? plain.slice(plain.indexOf(url) + url.length) : plain
  // Most print the link, then the code; the GitHub CLI prints the code first.
  const code =
    codePattern.exec(afterUrl)?.[0] ?? (url ? codePattern.exec(plain.slice(0, plain.indexOf(url)))?.[0] : null)
  return { url, code: code ?? null, paste: PASTE_PROMPT.test(plain) }
}

type Running = { child: ChildProcessWithoutNullStreams; done: Promise<SignInDone> }

export type SignInDeps = {
  /** Where a CLI's command is on this machine (the login shell's PATH), or null. `cli` names the sign-in. */
  resolve(binary: string, cli: string): Promise<string | null>
  /**
   * The environment that a login starts with, where it is not this process's.
   * On the desktop that is an agent's, with the login shell's PATH, so that a
   * CLI started through `env node` finds node.
   */
  env?: () => NodeJS.ProcessEnv
  spawn?: typeof spawn
  platform?: NodeJS.Platform
  /** How long a login asked to end has before it is killed. */
  killGraceMs?: number
}

/** How long a login asked to end gets before it is made to. */
const KILL_GRACE_MS = 5_000

export function createSignIns(deps: SignInDeps) {
  const running = new Map<string, Running>()
  // Sign-ins that were done at once, because the runtime was signed in already.
  const finished = new Set<string>()
  const spawnChild = deps.spawn ?? spawn
  const platform = deps.platform ?? process.platform
  // A login runs in a process group of its own, so ending it ends whatever it
  // started too (a CLI's helper, a browser opener), not only the CLI.
  const grouped = platform !== 'win32'
  const killGraceMs = deps.killGraceMs ?? KILL_GRACE_MS

  function signal(child: ChildProcessWithoutNullStreams, name: NodeJS.Signals): void {
    try {
      if (grouped && child.pid) process.kill(-child.pid, name)
      else child.kill(name)
    } catch {
      // Gone already.
    }
  }

  /** Ask a login to end, and make it end after the grace period; its group goes with it. */
  function end(child: ChildProcessWithoutNullStreams): void {
    signal(child, 'SIGTERM')
    const timer = setTimeout(() => signal(child, 'SIGKILL'), killGraceMs)
    timer.unref?.()
    child.once('close', () => {
      clearTimeout(timer)
      // Anything it started that outlived it.
      signal(child, 'SIGKILL')
    })
  }

  /**
   * Start `cli`'s login. It signs in where the agents that BuildDog starts
   * look for the sign-in: the runtime's folder in `setup`, which is a chat's
   * own setup where a chat asked, and otherwise this machine's.
   */
  async function start(cli: string, setup?: AgentSetupMode): Promise<SignInStarted> {
    const flow = signInFlow(cli)
    if (!flow) return { ok: false, message: copy.server.machine.machineSignIn.hasNoSignInBuildDog(cli) }
    const binary = await deps.resolve(flow.binary, cli)
    if (!binary) return { ok: false, message: copy.server.machine.machineSignIn.isNotInstalledOnThis(flow.binary) }
    const base = deps.env?.() ?? process.env
    const env = {
      ...base,
      ...flow.env,
      ...prepareAgentConfigLaunchEnv(cli, localAgentConfigContext(homedir(), base, setup)),
    }
    // On Windows a CLI is often the launcher that its package manager wrote
    // (`codex.cmd`), which is started as a chat starts it.
    const launch = (args: readonly string[]) => {
      const target = cliSpawnTarget(binary, [...args], { env, platform })
      return spawnChild(target.file, target.args, {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: grouped,
        ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      }) as ChildProcessWithoutNullStreams
    }
    // Signed in already in this folder, as when another chat's button signed
    // the runtime in: done at once, so the chat only sends its message again.
    if (flow.status && (await signedInAlready(launch(flow.status.args), flow.status.signedIn))) {
      const id = randomBytes(8).toString('hex')
      finished.add(id)
      return { ok: true, id, url: '', code: null, paste: false, signedIn: true }
    }
    let child: ChildProcessWithoutNullStreams
    try {
      child = launch(flow.args)
    } catch (error) {
      return {
        ok: false,
        message: copy.server.machine.machineSignIn.couldNotStart(
          flow.binary,
          error instanceof Error ? error.message : String(error),
        ),
      }
    }
    child.stdin.on('error', () => undefined)
    let output = ''
    let settleReady: (() => void) | null = null
    const ready = new Promise<void>((resolve) => (settleReady = resolve))
    const take = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-16_384)
      const read = readSignInOutput(output, flow.code)
      // Ready once the link is out, and for a device code once the code is too.
      if (read.url && (flow.kind !== 'device-code' || read.code) && (flow.kind !== 'paste' || read.paste))
        settleReady?.()
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    const done = new Promise<SignInDone>((resolve) => {
      child.once('error', (error) =>
        resolve({ ok: false, message: copy.server.machine.machineSignIn.couldNotStart(flow.binary, error.message) }),
      )
      child.once('close', (code) => {
        settleReady?.()
        const tail = output.replace(ESCAPES, '').trim().split('\n').slice(-2).join(' ')
        resolve(
          code === 0
            ? { ok: true }
            : { ok: false, message: copy.server.machine.machineSignIn.didNotSignIn(flow.binary, tail) },
        )
      })
    })
    const id = randomBytes(8).toString('hex')
    const timer = setTimeout(() => end(child), SIGN_IN_TIMEOUT_MS)
    timer.unref?.()
    running.set(id, { child, done })
    void done.finally(() => {
      clearTimeout(timer)
      running.delete(id)
    })
    await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, START_TIMEOUT_MS).unref?.())])
    const read = readSignInOutput(output, flow.code)
    if (!read.url) {
      end(child)
      const finished = await done
      return {
        ok: false,
        message: finished.ok ? copy.server.machine.machineSignIn.printedNoSignInLink(flow.binary) : finished.message,
      }
    }
    return {
      ok: true,
      id,
      url: read.url,
      code: flow.kind === 'device-code' ? read.code : null,
      paste: flow.kind === 'paste',
    }
  }

  return {
    start,
    /** A code the browser showed, typed back to a login that asked for one. */
    paste(id: string, code: string): { ok: boolean } {
      const entry = running.get(id)
      if (!entry || !/^[\x20-\x7e]{1,4096}$/u.test(code)) return { ok: false }
      entry.child.stdin.write(`${code.trim()}\n`)
      return { ok: true }
    },
    wait(id: string): Promise<SignInDone> {
      if (finished.delete(id)) return Promise.resolve({ ok: true })
      return (
        running.get(id)?.done ??
        Promise.resolve({ ok: false, message: copy.server.machine.machineSignIn.thatSignInHasAlready })
      )
    },
    cancel(id: string): void {
      const entry = running.get(id)
      if (entry) end(entry.child)
    },
    /**
     * End every login still waiting: the server is stopping, and may be gone
     * before a grace period would run out. A login waiting on a person has
     * nothing to save, so its group is killed outright.
     */
    stopAll(): void {
      for (const entry of running.values()) {
        signal(entry.child, 'SIGTERM')
        signal(entry.child, 'SIGKILL')
      }
    },
  }
}

export type SignIns = ReturnType<typeof createSignIns>

/** How long a CLI is given to say whether it is signed in. */
const STATUS_TIMEOUT_MS = 15_000

/**
 * Whether a CLI's status question says that it is signed in: it exits 0, and
 * prints `signedIn` where that is given. Anything else, a CLI that takes too
 * long included, reads as not signed in, so the sign-in runs.
 */
function signedInAlready(child: ChildProcessWithoutNullStreams, signedIn?: RegExp): Promise<boolean> {
  return new Promise((resolve) => {
    let output = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve(false)
    }, STATUS_TIMEOUT_MS)
    timer.unref?.()
    child.stdin.on('error', () => undefined)
    child.stdin.end()
    const take = (chunk: Buffer) => (output = (output + chunk.toString('utf8')).slice(-4_096))
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.once('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0 && (!signedIn || signedIn.test(output.replace(ESCAPES, ''))))
    })
  })
}

/** Where a command is on this process's PATH (a detached server's is its login shell's), or null. */
export function resolveOnPath(binary: string): Promise<string | null> {
  if (!/^[A-Za-z0-9._-]+$/u.test(binary)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', 'command -v "$1"', 'sh', binary], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
    child.once('error', () => resolve(null))
    child.once('close', (code) => {
      const path = out.trim().split('\n')[0] ?? ''
      resolve(code === 0 && path.startsWith('/') ? path : null)
    })
  })
}

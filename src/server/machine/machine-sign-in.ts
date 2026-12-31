import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdtemp, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { cliForConversationProvider, conversationClis } from '../../shared/conversation-harness'
import { copy } from '../../shared/copy'
import { isCustomAgentCli } from '../../shared/custom-agents'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { localAgentConfigContext, prepareAgentConfigLaunchEnv } from '../platform/agent-config-dirs'
import { codexSharedLoginFolder } from '../../main/environments/container/container-logins'
import { agentPolicyRefusal, withPolicyAgentEnv } from '../../main/agent-policy'
import { privateSettingsFile, withPinnedVariables } from '../../main/claude-pinned-settings'
import { codexEnvFileRefusal, codexFolder } from '../../main/codex-cap'
import { cliSpawnTarget } from '../../main/providers/cli-child-process'
import { errorMessage } from '../../shared/errors'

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
//                               the code the browser shows is pasted back. It
//                               opens a browser here too, whose page finishes
//                               the login with no code, so that is kept from
//                               opening only when the person is elsewhere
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
const GITHUB_SIGN_IN = 'github'

export type SignInFlow = {
  /** What is signed in to, in words. */
  name: string
  /** The command's name on PATH. */
  binary: string
  args: readonly string[]
  env?: Readonly<Record<string, string>>
  /** Added when the person who signs in is at another machine, where a page opened on this one is seen by nobody. */
  elsewhereEnv?: Readonly<Record<string, string>>
  kind: 'device-code' | 'browser' | 'paste'
  /** How the one-time code looks, where it is not GitHub's `ABCD-1234`. */
  code?: RegExp
  /** A refusal that the person can lift, as the CLI prints it, and what to do about it in plain words. */
  refusal?: { printed: RegExp; says: string }
}

/** GitLab's sign-in, for first-run setup's clone step. */
const GITLAB_SIGN_IN = 'gitlab'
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
    // The account has sign-in by device code turned off: the CLI prints the first for a 404 and the second for a 403.
    refusal: {
      printed: /device code login is not enabled|device code request failed with status (?:403|404)\b/iu,
      says: copy.server.machine.machineSignIn.codexDeviceCodeIsOff,
    },
  },
  cursor: { name: 'Cursor', binary: 'cursor-agent', args: ['login'], env: { NO_OPEN_BROWSER: '1' }, kind: 'browser' },
  'claude-code': {
    name: 'Claude Code',
    binary: 'claude',
    args: ['auth', 'login'],
    // The command that it opens its page with: `true` does nothing, and the link is printed all the same.
    elsewhereEnv: { BROWSER: 'true' },
    kind: 'paste',
  },
  grok: { name: 'Grok Build', binary: 'grok', args: ['login', '--device-auth'], kind: 'device-code' },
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

/** Whether a sign-in is a code host's tool. The managed policy's list of agents is not about those. */
const isCodeHostSignIn = (cli: string): boolean =>
  cli === GITHUB_SIGN_IN || cli === GITLAB_SIGN_IN || cli.split(':')[0] === GITEA_SIGN_IN

/**
 * The flow a sign-in names: a CLI's id or GitHub's (`SIGN_IN_FLOWS`), else a
 * chat's provider, whose CLI it is. Null when neither has one.
 */
export function signInCli(name: string): string | null {
  // A CLI by its own id: one with a flow here, or a chat's CLI that has none (told its command).
  if (signInFlow(name) || conversationClis().includes(name) || isCustomAgentCli(name)) return name
  return cliForConversationProvider(name)
}

export type SignInStarted =
  { ok: true; id: string; url: string; code: string | null; paste: boolean } | { ok: false; message: string }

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

/**
 * Why a login failed, in the CLI's own words. Claude Code prints its error on
 * the line of its paste prompt ("Paste code here if prompted > Couldn't log
 * in: …") or after it, so where there is a prompt the reason is what follows
 * the last one, and nothing when nothing does. Otherwise it is the last line.
 * A line that only pointed at the link ("…, visit: <link>") is not a reason.
 */
export function signInFailureReason(output: string): string {
  let lines = output.replace(ESCAPES, '').split(/\r?\n/u)
  let promptLine = -1
  lines.forEach((line, index) => {
    if (PASTE_PROMPT.test(line)) promptLine = index
  })
  if (promptLine >= 0) {
    const line = lines[promptLine]!
    const end = line.indexOf('>', PASTE_PROMPT.exec(line)!.index)
    lines = [end >= 0 ? line.slice(end + 1) : '', ...lines.slice(promptLine + 1)]
  }
  const reasons = lines
    .map((line) => line.replace(new RegExp(URL, 'gu'), '').replace(/\s+/gu, ' ').trim())
    .filter((line) => line && !line.endsWith(':'))
  return reasons.at(-1) ?? ''
}

/**
 * Put Codex's login from the private folder `from` into the folder that the
 * containers on a host share. An agent in any of them can change that folder,
 * so nothing in it is read or deleted, and a link in its place is refused:
 * following it would write into this container's own files. The rename puts
 * the login in whole, and replaces a link of the login's name.
 */
async function shareCodexLogin(from: string, shared: string): Promise<void> {
  // not-copy: Shown as the reason after BuildDog's own sentence, as a system error is.
  if (!(await lstat(shared)).isDirectory()) throw new Error(`${shared} is not a folder`)
  const temporary = join(shared, `.auth-${randomBytes(8).toString('hex')}`)
  try {
    await copyFile(join(from, 'auth.json'), temporary, constants.COPYFILE_EXCL)
    await rename(temporary, join(shared, 'auth.json'))
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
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
  /** Where Codex's login goes once it is signed in, in a chat container; a test names a folder of its own. */
  codexSharedFolder?: typeof codexSharedLoginFolder
  spawn?: typeof spawn
  platform?: NodeJS.Platform
  /** How long a login asked to end has before it is killed. */
  killGraceMs?: number
}

/** How long a login asked to end gets before it is made to. */
const KILL_GRACE_MS = 5_000

export function createSignIns(deps: SignInDeps) {
  const running = new Map<string, Running>()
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
   * own setup where a chat asked, and otherwise this machine's. `elsewhere`
   * says that the person who asked is at another machine.
   */
  async function start(
    cli: string,
    setup?: AgentSetupMode,
    _chat?: SignInChat,
    elsewhere = false,
  ): Promise<SignInStarted> {
    const flow = signInFlow(cli)
    if (!flow) return { ok: false, message: copy.server.machine.machineSignIn.hasNoSignInBuildDog(cli) }
    const agent = !isCodeHostSignIn(cli)
    const refused = agent ? agentPolicyRefusal(cli) : null
    if (refused) return { ok: false, message: refused }
    const binary = await deps.resolve(flow.binary, cli)
    if (!binary) return { ok: false, message: copy.server.machine.machineSignIn.isNotInstalledOnThis(flow.binary) }
    const base = deps.env?.() ?? process.env
    const shared = cli === 'codex' ? (deps.codexSharedFolder ?? codexSharedLoginFolder)(base) : null
    const privateFolder = shared ? await mkdtemp(join(homedir(), '.codex-sign-in-')) : null
    const removePrivate = async () => {
      if (privateFolder) await rm(privateFolder, { recursive: true, force: true }).catch(() => undefined)
    }
    const launchEnv: NodeJS.ProcessEnv = {
      ...base,
      ...flow.env,
      // Windows has no `true` to run, so its page opens as before.
      ...(elsewhere && platform !== 'win32' ? flow.elsewhereEnv : {}),
      ...prepareAgentConfigLaunchEnv(cli, localAgentConfigContext(homedir(), base, setup)),
    }
    const env = {
      ...(agent ? withPolicyAgentEnv(cli, launchEnv) : launchEnv),
      ...(privateFolder ? { CODEX_HOME: privateFolder } : {}),
    }
    const envFileRefused = cli === 'codex' ? codexEnvFileRefusal(codexFolder(env)) : null
    if (envFileRefused) {
      await removePrivate()
      return { ok: false, message: envFileRefused }
    }
    // On Windows a CLI is often the launcher that its package manager wrote
    // (`codex.cmd`), which is started as a chat starts it.
    let child: ChildProcessWithoutNullStreams
    try {
      const pinned = cli === 'claude-code' ? withPinnedVariables(cli) : null
      const args = [...(pinned ? ['--settings', privateSettingsFile(JSON.stringify(pinned))] : []), ...flow.args]
      const target = cliSpawnTarget(binary, args, { env, platform })
      child = spawnChild(target.file, target.args, {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: grouped,
        ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      }) as ChildProcessWithoutNullStreams
    } catch (error) {
      await removePrivate()
      return {
        ok: false,
        message: copy.server.machine.machineSignIn.couldNotStart(flow.binary, errorMessage(error)),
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
    const ended = new Promise<SignInDone>((resolve) => {
      child.once('error', (error) =>
        resolve({ ok: false, message: copy.server.machine.machineSignIn.couldNotStart(flow.binary, error.message) }),
      )
      child.once('close', (code) => {
        settleReady?.()
        resolve(
          code === 0
            ? { ok: true }
            : {
                ok: false,
                // Ended by a signal (timed out, cancelled): the CLI gave no reason.
                message: copy.server.machine.machineSignIn.didNotSignIn(
                  flow.name,
                  code === null
                    ? ''
                    : flow.refusal?.printed.test(output)
                      ? flow.refusal.says
                      : signInFailureReason(output),
                ),
              },
        )
      })
    })
    const done = !(shared && privateFolder)
      ? ended
      : ended.then(async (result) => {
          try {
            if (result.ok) await shareCodexLogin(privateFolder, shared)
            return result
          } catch (error) {
            const why = errorMessage(error)
            return { ok: false, message: copy.server.machine.machineSignIn.couldNotSaveSignIn(flow.name, why) }
          } finally {
            await removePrivate()
          }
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

/**
 * The logins as the BuildDog protocol runs them. `start` is told the chat that
 * asked, where one did, for whoever hears that its CLI is signed in
 * (`signInsHeardByChats`).
 */
export type SignIns = ReturnType<typeof createSignIns>

export type SignInChat = { workspaceId: string; agentId: string }

/**
 * The same logins, telling `signedIn` of each one that a chat asked for once it
 * has finished: once per login, however many clients wait on it, and also when
 * the client that started it has gone.
 */
export function signInsHeardByChats(signIns: SignIns, signedIn: (chat: SignInChat) => void): SignIns {
  return {
    ...signIns,
    async start(cli, setup, chat, elsewhere) {
      const started = await signIns.start(cli, setup, chat, elsewhere)
      if (started.ok && chat)
        void signIns.wait(started.id).then((done) => {
          if (done.ok) signedIn(chat)
        })
      return started
    },
  }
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

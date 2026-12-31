import type {
  AgentCli,
  CliDetectResult,
  CliInstallInput,
  CliInstallMethodInfo,
  CliInstallResult,
  CliRuntimeSettings,
} from '../shared/electron-api'
import type { StudioCliProbeAnswer } from '../../packages/studio-protocol/src/environment-access'
import type { PluginInstallMethod, PluginInstallPlatform, PluginManifest } from '../shared/plugin-manifest'
import { getPluginManifest } from './plugin-registry-instance'
import { agentPolicyRefusal } from './agent-policy'
import { installsRefusal } from '../server/policy/installs-policy'
import {
  chooseCliUpdateCommand,
  fetchNpmLatestVersion,
  foreignPackageManager,
  installedByHomebrew,
  installedByWinGet,
  localCliInstallFs,
} from './cli-version-advisory'
import { currentRuntimeEnv, ensureManagedRuntimeShims, withManagedRuntimePath } from './managed-runtime'
import { runSpawnDescriptor, type RunOutcome, type SpawnDescriptor } from './process-run'
import { knownDefaultWslDistro, resolveDefaultWslDistro, wslLoginScript, wslScriptDescriptor } from './hosts/wsl-distro'
import { runInWslGroup, type WslGroupOutcome } from './hosts/wsl-group-run'
import { hostRegistry } from './hosts/host-registry'
import {
  LOCAL_HOST_ID,
  distroOfHostId,
  isWslHostId,
  runtimeHostId,
  type ExecutionHostId,
} from '../shared/execution-host'
import { ansiPlainText } from '../shared/conversation/ansi'
import {
  findExecutable,
  lastKnownLoginShellEnv,
  searchDirectories,
  sharedLoginShellPath,
  withLoginShellEnv,
} from './login-shell-path'
import { cliInstallProblem, npmCannotWorkHere } from './cli-install-problem'
import { helpListsSubcommand, planCliUpdate } from './cli-update-plan'
import { compareSemver } from '../shared/semver'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'
import type { AgentFailure } from '../../packages/conversation-protocol/src/failure'
import { forgetSharedGhLocation } from './github/gh'
import { access, constants as fsConstants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { cliProbeEnv } from './cli-probe-env'
import { resolveWindowsCommand, windowsPowerShellPath } from './command-on-path'
import { cliSpawnTarget } from './providers/cli-child-process'
import { powerShellSingleQuoted } from '../shared/powershell-quote'
import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'
import { customAgentStore } from '../server/custom-agents/custom-agent-store'
import { isCustomAgentCli } from '../shared/custom-agents'

// Exit code our probe scripts use to signal "binary not found on PATH" so we
// can distinguish a missing CLI from a CLI that exists but whose --version
// failed for some other reason.
const NOT_FOUND_EXIT = 3
const PATH_SENTINEL = 'BUILDDOG_PATH:'

export type { SpawnDescriptor }

// Maps the OS platform + the machine a CLI runs on onto the manifest install
// bucket. A WSL distribution is a logical target (Windows host, POSIX guest)
// distinct from win32.
export function resolveInstallPlatform(
  platform: NodeJS.Platform,
  hostId: string | null | undefined,
): PluginInstallPlatform {
  if (platform === 'win32') return isWslHostId(hostId) ? 'wsl' : 'win32'
  if (platform === 'darwin') return 'darwin'
  // Treat any other POSIX-like platform (linux, and uncommon ones) as linux.
  return 'linux'
}

// The distribution a WSL descriptor passes to `-d`: the one the host names,
// else the default, read once and cached. A failed read leaves the descriptor
// without `-d`, which is the default distribution anyway.
async function wslDistroFor(target: PluginInstallPlatform, hostId: string | null | undefined): Promise<string | null> {
  if (target !== 'wsl') return null
  return distroOfHostId(hostId) ?? (await resolveDefaultWslDistro().catch(() => null))
}

type PosixTarget = Exclude<PluginInstallPlatform, 'win32'>

function isPosixTarget(target: PluginInstallPlatform): target is PosixTarget {
  return target === 'darwin' || target === 'linux' || target === 'wsl'
}

function posixSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

// Wraps a shell snippet in the right host shell for the target. POSIX targets
// run through a login shell so user-local install dirs (~/.local/bin, npm
// global prefix) are on PATH. WSL routes through wsl.exe into the named
// distribution (else the default), with the script on stdin (see
// hosts/wsl-distro.ts for why never on the command line); its stdin is closed
// for everything the script runs, so a command that reads input cannot
// swallow the rest of the script.
function shellDescriptorForScript(
  target: PluginInstallPlatform,
  script: string,
  distro?: string | null,
): SpawnDescriptor {
  if (target === 'win32') {
    return {
      file: windowsPowerShellPath(),
      // not-copy: PowerShell's command-line arguments.
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    }
  }
  if (target === 'wsl') {
    return wslScriptDescriptor(distro ?? knownDefaultWslDistro(), wslLoginScript(`{\n${script}\n} </dev/null`))
  }
  return { file: 'bash', args: ['-lc', script] }
}

// Builds a script that exits NOT_FOUND_EXIT when a prerequisite binary (npm,
// brew, curl, …) is absent, without invoking it.
export function buildExistsDescriptor(input: {
  binary: string
  target: PosixTarget
  distro?: string | null
}): SpawnDescriptor {
  const { binary, target, distro } = input
  const bin = posixSingleQuote(binary)
  return shellDescriptorForScript(target, `command -v ${bin} >/dev/null 2>&1 || exit ${NOT_FOUND_EXIT}`, distro)
}

// Builds the descriptor that runs an install method's command verbatim in the
// target shell.
export function buildInstallDescriptor(input: {
  shell: string
  target: PluginInstallPlatform
  distro?: string | null
}): SpawnDescriptor {
  return shellDescriptorForScript(input.target, input.shell, input.distro)
}

export function parseProbeOutput(stdout: string): {
  installed: boolean
  version: string | null
  resolvedPath: string | null
} {
  let resolvedPath: string | null = null
  const versionLines: string[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith(PATH_SENTINEL)) {
      resolvedPath = line.slice(PATH_SENTINEL.length).trim() || null
      continue
    }
    versionLines.push(line)
  }
  // First non-path line that carries a version-looking token, else the first
  // line, else null.
  const version = versionLines.find((line) => /\d+\.\d+/.test(line)) ?? versionLines[0] ?? null
  return { installed: true, version, resolvedPath }
}

function runDescriptor(
  desc: SpawnDescriptor,
  onData?: (chunk: string) => void,
  env: NodeJS.ProcessEnv = process.env,
  // When set, the child is killed at the deadline and the outcome reads as
  // not-found — a probe that hangs (e.g. a slow interactive shell profile)
  // must never wedge the caller. Callers that must tell "no such binary" from
  // "the probe never answered" read the outcome's `timedOut` instead.
  timeoutMs?: number,
): Promise<RunOutcome> {
  return runSpawnDescriptor(desc, {
    ...(onData ? { onData } : {}),
    env,
    ...(timeoutMs ? { timeoutMs } : {}),
    timedOutCode: NOT_FOUND_EXIT,
  })
}

function resolveBinary(manifest: PluginManifest, runtime?: Partial<CliRuntimeSettings>): string {
  // The program of an agent that the person added is the one they saved for it.
  if (isCustomAgentCli(manifest.id)) return manifest.binary
  const override = typeof runtime?.command === 'string' ? runtime.command.trim() : ''
  return override || manifest.binary
}

function stringProcessEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

// Probes run shells whose profiles we do not control, and CLIs whose
// `--version` we do not control either; a hard deadline keeps a pathological
// config (a ~/.bash_profile that starts tmux, prompts, or waits on a network
// mount) or a hung binary from wedging provider listing or availability checks.
const PROBE_TIMEOUT_MS = 10_000

// Builds the environment used to run install commands (and the post-install
// re-detect): the managed `node`/`npm` shims and the writable npm prefix bin
// are prepended to PATH so npm-based installs (e.g. Codex) work with no user
// Node, and the freshly installed binary is discoverable on the next probe.
// Returns null when no managed runtime is vendored, so callers fall back to the
// user's own PATH unchanged.
function managedInstallEnv(): Record<string, string> | null {
  const runtimeEnv = currentRuntimeEnv()
  const shims = ensureManagedRuntimeShims(runtimeEnv)
  if (!shims) return null
  const withShims = withManagedRuntimePath(stringProcessEnv(), shims.shimDir, runtimeEnv.platform)
  return withManagedRuntimePath(withShims, shims.prefixBinDir, runtimeEnv.platform)
}

export type ProbeVerdict = {
  parsed: ReturnType<typeof parseProbeOutput>
  // True when a probe was killed at its deadline, so an "absent" parse is a
  // non-answer rather than a verdict.
  inconclusive: boolean
}

// The login-shell PATH for the whole app session (see login-shell-path.ts): one
// shell answers it, every binary lookup after that is done in this process.
const loginShellPath = sharedLoginShellPath()

/**
 * Drop the session's login-shell PATH so the next probe asks a shell again.
 * Called on a forced availability refresh and before the re-detect that follows
 * an install or update: an installer is exactly what appends a directory to
 * `~/.zshrc`, and the verdict after it must see that directory.
 */
export function invalidateLoginShellPath(): void {
  loginShellPath.invalidate()
  cliExecutables.invalidate()
  // gh is looked up on the same PATH, and a forced re-check should see it too.
  forgetSharedGhLocation()
}

// Host macOS/Linux: resolve the binary against the session's login-shell PATH
// in this process, then run only the binary itself for its version. That is
// one process per INSTALLED CLI and none for an absent one, where this used to
// be a login shell per CLI and a second, interactive one for every CLI bash
// could not see.
async function runHostVersionProbe(input: {
  binary: string
  versionArgs: string[]
  env: NodeJS.ProcessEnv
}): Promise<ProbeVerdict> {
  const { binary, versionArgs, env } = input
  const loginPath = await loginShellPath.resolve(env)
  const directories = searchDirectories(loginPath, env.PATH)
  const resolvedPath = await findExecutable(binary, directories)
  if (!resolvedPath) {
    // Absent from the process PATH alone is not a verdict: that PATH is the one
    // a Dock launch gets, without anything the person's shell config adds.
    return { parsed: ABSENT, inconclusive: loginPath === null }
  }
  // The binary is run with the PATH it was found on, so a `#!/usr/bin/env node`
  // script finds the same `node` a terminal would give it.
  const outcome = await runDescriptor(
    { file: resolvedPath, args: versionArgs },
    undefined,
    { ...env, PATH: directories.join(':') },
    PROBE_TIMEOUT_MS,
  )
  // Found, whatever `--version` did: the shell probe ignored its exit code too
  // (`|| true`). A binary that would not start or answered nothing is installed
  // with no version, never "not installed".
  const printed = outcome.spawnFailed ? '' : `${outcome.stdout}\n${outcome.stderr}`
  const parsed = parseProbeOutput(`${PATH_SENTINEL}${resolvedPath}\n${printed}`)
  return { parsed, inconclusive: false }
}

// This PC natively: the same two steps as macOS and Linux, with the lookup
// Windows makes. No shell is asked, so nothing can name a file that only a
// shell can run, and an absent CLI costs no process.
async function runWindowsVersionProbe(input: {
  binary: string
  versionArgs: string[]
  env: NodeJS.ProcessEnv
}): Promise<ProbeVerdict> {
  const { binary, versionArgs, env } = input
  const resolvedPath = await resolveWindowsCommand(binary, env)
  if (!resolvedPath) {
    return { parsed: ABSENT, inconclusive: false }
  }
  const outcome = await runDescriptor(
    cliSpawnTarget(resolvedPath, versionArgs, { platform: 'win32', env }),
    undefined,
    env,
    PROBE_TIMEOUT_MS,
  )
  // Found, whatever `--version` did, as on macOS and Linux.
  const printed = outcome.spawnFailed || outcome.timedOut ? '' : `${outcome.stdout}\n${outcome.stderr}`
  return { parsed: parseProbeOutput(`${PATH_SENTINEL}${resolvedPath}\n${printed}`), inconclusive: false }
}

// A CLI of this machine's own. A WSL machine is asked through its helper.
async function runVersionProbe(input: {
  binary: string
  versionArgs: string[]
  target: PluginInstallPlatform
  env: NodeJS.ProcessEnv
}): Promise<ProbeVerdict> {
  return input.target === 'win32' ? runWindowsVersionProbe(input) : runHostVersionProbe(input)
}

// PATH augmentation matching what terminal launches get (the managed runtime
// shims), so a managed install is never invisible to a probe.
export function defaultProbeEnv(): NodeJS.ProcessEnv {
  return managedInstallEnv() ?? stringProcessEnv()
}

// Runs an installed CLI with fixed arguments through a login bash, as the
// version probe finds it. It `exec`s the binary so the deadline's kill reaches
// the CLI itself rather than only the shell wrapped around it.
export function buildCommandDescriptor(input: {
  binary: string
  args: string[]
  target: PosixTarget
  distro?: string | null
}): SpawnDescriptor {
  const { binary, args, target, distro } = input
  return shellDescriptorForScript(target, `exec ${[binary, ...args].map(posixSingleQuote).join(' ')}`, distro)
}

// Runs an installed CLI with fixed arguments the way detection found it, so
// the command that was found is the command that runs. Model discovery is the
// caller: `codex debug models` and siblings.
export async function runCliCommand(input: {
  binary: string
  args: string[]
  /** The machine to run on; absent is this one. */
  hostId?: string | null
  timeoutMs: number
  env?: NodeJS.ProcessEnv
  /** Variables set on top of that environment, on whichever machine runs the command. */
  setEnv?: Readonly<Record<string, string>>
}): Promise<RunOutcome> {
  const target = resolveInstallPlatform(process.platform, input.hostId)
  const setEnv = Object.entries(input.setEnv ?? {})
  // A WSL machine runs it through its helper, with the person's login PATH;
  // `env` sets the variables there.
  if (target === 'wsl') {
    const argv = [input.binary, ...input.args]
    return hostRegistry()
      .get(input.hostId)
      .runCommand(setEnv.length > 0 ? ['env', ...setEnv.map(([key, value]) => `${key}=${value}`), ...argv] : argv, {
        timeoutMs: input.timeoutMs,
      })
  }
  const env = { ...(input.env ?? defaultProbeEnv()), ...input.setEnv }
  if (target === 'win32') {
    const found = await resolveWindowsCommand(input.binary, env)
    if (!found) return { code: NOT_FOUND_EXIT, stdout: '', stderr: '', timedOut: false, spawnFailed: true }
    return runDescriptor(cliSpawnTarget(found, input.args, { platform: 'win32', env }), undefined, env, input.timeoutMs)
  }
  return runDescriptor(
    buildCommandDescriptor({ binary: input.binary, args: input.args, target }),
    undefined,
    env,
    input.timeoutMs,
  )
}

// Outcome of probing a binary the app does not manage as an Agent CLI (`git`,
// `gh`). The three cases stay distinct: a probe that could not answer is never
// reported as a missing binary, and a resolved outcome always carries a real
// version line.
export type BinaryVersionProbe =
  | { outcome: 'resolved'; version: string; resolvedPath: string | null }
  | { outcome: 'not_installed' }
  | { outcome: 'probe_failed' }

// Exported so the branch that keeps a killed probe out of the not-installed
// bucket is directly asserted; probeBinaryVersion is the only caller.
export function binaryVersionProbeFrom({ parsed, inconclusive }: ProbeVerdict): BinaryVersionProbe {
  if (!parsed.installed) return inconclusive ? { outcome: 'probe_failed' } : { outcome: 'not_installed' }
  // Resolved without a version line means the probe ran but told us nothing
  // usable; reporting success with an empty version would put a placeholder on
  // screen.
  if (!parsed.version) return { outcome: 'probe_failed' }
  return { outcome: 'resolved', version: parsed.version, resolvedPath: parsed.resolvedPath }
}

// `options.userPathOnly` looks the binary up on the person's own PATH alone,
// without the app's managed node/npm shims in front of it: the question "can
// an agent's shell run `npm install` here" is about what that shell has, and
// the shims are only ever handed to the app's own installers.
export async function probeBinaryVersion(
  binary: string,
  options: { userPathOnly?: boolean } = {},
): Promise<BinaryVersionProbe> {
  try {
    return binaryVersionProbeFrom(
      await runVersionProbe({
        binary,
        versionArgs: ['--version'],
        target: resolveInstallPlatform(process.platform, LOCAL_HOST_ID),
        env: options.userPathOnly ? stringProcessEnv() : defaultProbeEnv(),
      }),
    )
  } catch {
    return { outcome: 'probe_failed' }
  }
}

// ── Batched detection (WSL) ─────────────────────────────────────────────────
//
// A WSL machine is asked about all of its CLIs in one request to its helper
// (`WslHost.detectClis`), which walks the person's login PATH without a shell
// and runs `--version` only for a binary that changed since it last asked.

type ProbeAnswer = ReturnType<typeof parseProbeOutput> | { error: string }

const ABSENT: ReturnType<typeof parseProbeOutput> = { installed: false, version: null, resolvedPath: null }

export type DetectCliBatchDeps = {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  /** This machine's own detection of one CLI; absent is the real probe. */
  detectHere?: typeof detectCliHere
  /** A WSL machine's own detection (its Studio server's); absent is the host registry's. */
  detectOnHost?: (
    hostId: ExecutionHostId,
    requests: ReadonlyArray<{ cli: AgentCli; runtime?: Partial<CliRuntimeSettings> }>,
    options: { force: boolean },
  ) => Promise<CliDetectResult[]>
  /**
   * Look again rather than trust what the machine remembers: a WSL server keeps
   * each binary's `--version` while its size and mtime stand still, and an npm
   * update can leave both of a launcher script unchanged. Re-check and the
   * detection after an install or update pass it.
   */
  force?: boolean
}

function detectResult(cli: AgentCli, binary: string, hostId: ExecutionHostId, answer: ProbeAnswer): CliDetectResult {
  return 'error' in answer
    ? { cli, binary, ...ABSENT, hostId, error: answer.error }
    : { cli, binary, ...answer, hostId, error: null }
}

/**
 * `detectCli` for many CLIs at once: each WSL machine is one request to its
 * helper, and each CLI of this machine is its own probe.
 */
export async function detectCliBatch(
  requests: ReadonlyArray<{ cli: AgentCli; runtime?: Partial<CliRuntimeSettings> }>,
  deps: DetectCliBatchDeps = {},
): Promise<CliDetectResult[]> {
  const platform = deps.platform ?? process.platform
  const results: CliDetectResult[] = []
  const wsl = new Map<ExecutionHostId, number[]>()
  const here: number[] = []
  requests.forEach(({ cli, runtime }, index) => {
    const manifest = getPluginManifest(cli)
    const hostId = runtimeHostId(runtime)
    if (!manifest) {
      results[index] = detectResult(cli, cli, hostId, {
        error: copy.main.cliRuntimeInstall.noPluginManifestFoundFor(cli),
      })
      return
    }
    const target = resolveInstallPlatform(platform, hostId)
    if (target === 'wsl') {
      // An agent that the person added is on this computer alone.
      if (isCustomAgentCli(cli)) {
        results[index] = detectResult(cli, manifest.binary, hostId, ABSENT)
        return
      }
      wsl.set(hostId, [...(wsl.get(hostId) ?? []), index])
      return
    }
    here.push(index)
  })

  const force = deps.force === true
  const detectOnHost =
    deps.detectOnHost ??
    ((
      hostId: ExecutionHostId,
      group: ReadonlyArray<{ cli: AgentCli; runtime?: Partial<CliRuntimeSettings> }>,
      options: { force: boolean },
    ) => hostRegistry().get(hostId).detectClis(group, options))
  await Promise.all([
    ...here.map(async (index) => {
      results[index] = await (deps.detectHere ?? detectCliHere)(
        requests[index].cli,
        requests[index].runtime,
        deps.env,
        platform,
      )
    }),
    ...[...wsl].map(async ([hostId, indexes]) => {
      let answers: CliDetectResult[]
      try {
        answers = await detectOnHost(
          hostId,
          indexes.map((index) => requests[index]),
          { force },
        )
      } catch (error) {
        const failed = { error: errorMessage(error) }
        answers = indexes.map((index) => detectResult(requests[index].cli, requests[index].cli, hostId, failed))
      }
      indexes.forEach((index, position) => {
        results[index] =
          answers[position] ??
          detectResult(requests[index].cli, requests[index].cli, hostId, {
            error: copy.main.cliRuntimeInstall.noAnswer,
          })
      })
    }),
  ])
  return results
}

// ── What a WSL machine's Studio is asked, and what its answer means ─────────

export type CliProbeRequest =
  { cli: AgentCli; binary: string; versionArgs: string[] } | { cli: AgentCli; binary: string; error: string }

/** What the helper's `cli.detect` is asked about one CLI. */
export function cliProbeRequest(cli: AgentCli, runtime?: Partial<CliRuntimeSettings>): CliProbeRequest {
  const manifest = getPluginManifest(cli)
  if (!manifest) return { cli, binary: cli, error: copy.main.cliRuntimeInstall.noPluginManifestFoundFor(cli) }
  return { cli, binary: resolveBinary(manifest, runtime), versionArgs: manifest.detect?.versionArgs ?? ['--version'] }
}

/** A distribution's answer as a detection result, read by the same parser as every other probe. */
export function detectResultFromProbe(
  probe: CliProbeRequest,
  answer: StudioCliProbeAnswer,
  hostId: ExecutionHostId,
): CliDetectResult {
  if ('error' in answer) return detectResult(probe.cli, probe.binary, hostId, { error: answer.error })
  if (!answer.found) return detectResult(probe.cli, probe.binary, hostId, ABSENT)
  // A CLI whose `--version` ran out of time was still found: installed, with
  // whatever it printed before.
  return detectResult(
    probe.cli,
    probe.binary,
    hostId,
    parseProbeOutput(`${PATH_SENTINEL}${answer.path}\n${answer.output}`),
  )
}

export async function detectCli(
  cli: AgentCli,
  runtime?: Partial<CliRuntimeSettings>,
  env?: NodeJS.ProcessEnv,
  options: { force?: boolean } = {},
): Promise<CliDetectResult> {
  const target = resolveInstallPlatform(process.platform, runtimeHostId(runtime))
  if (target !== 'wsl') return detectCliHere(cli, runtime, env)
  const [result] = await detectCliBatch([{ cli, runtime }], {
    ...(env ? { env } : {}),
    ...(options.force ? { force: true } : {}),
  })
  return result
}

/** One CLI of this machine's own: found on its PATH, and asked for its version. */
async function detectCliHere(
  cli: AgentCli,
  runtime?: Partial<CliRuntimeSettings>,
  env?: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): Promise<CliDetectResult> {
  const manifest = getPluginManifest(cli)
  const hostId = runtimeHostId(runtime)
  if (!manifest) {
    return detectResult(cli, cli, hostId, { error: copy.main.cliRuntimeInstall.noPluginManifestFoundFor(cli) })
  }
  const binary = resolveBinary(manifest, runtime)
  const target = resolveInstallPlatform(platform, hostId)
  // An agent that the person added is only looked for. Nothing says what its
  // program would do with `--version`, and its handshake gives its version.
  if (isCustomAgentCli(cli)) {
    const { path, error } = await findProgram(binary, env ?? defaultProbeEnv())
    return {
      cli,
      binary,
      installed: path !== null,
      version: customAgentStore().get(cli)?.version ?? null,
      resolvedPath: path,
      hostId,
      error,
    }
  }
  const versionArgs = manifest.detect?.versionArgs ?? ['--version']
  try {
    // An explicit caller env still wins over the default probe PATH.
    const { parsed, inconclusive } = await runVersionProbe({
      binary,
      versionArgs,
      target,
      env: { ...(env ?? defaultProbeEnv()), ...cliProbeEnv(cli) },
    })
    // On the host, a binary missing while no shell would say what PATH the
    // person has is a non-answer. Reported as an error, availability leaves it
    // out (the renderer keeps it visible as "unknown") and does not cache it,
    // rather than holding a false "not installed" for the length of the cache.
    if (inconclusive && !parsed.installed) {
      return detectResult(cli, binary, hostId, { error: copy.main.cliRuntimeInstall.noLoginShellAnsweredWith })
    }
    return detectResult(cli, binary, hostId, parsed)
  } catch (error) {
    return detectResult(cli, binary, hostId, { error: errorMessage(error) })
  }
}

/** Where a CLI was found, or null with what the lookup said when it was not. */
export type CliExecutableLookup = { path: string | null; error: string | null }

export type CliExecutableResolver = {
  /** Where to start `cli` from; see CliExecutableLookup. */
  resolve(cli: AgentCli, runtime?: Partial<CliRuntimeSettings>): Promise<CliExecutableLookup>
  /** Forget resolved paths (every CLI's when none is named). */
  invalidate(cli?: AgentCli): void
}

/**
 * Where each CLI a chat starts lives, looked up once per CLI, machine and
 * command override rather than before every process start. A chat's child is
 * started on its first turn and again after every idle reap, suspend, preset
 * or mode change and command probe; a full detection there ran the CLI only to
 * print a version nobody reads, which put a second process on the critical
 * path of every respawn. A remembered path that is no longer an executable
 * file is looked up again, and an install, an update or a forced availability
 * refresh forgets every path.
 */
export function createCliExecutableResolver(deps: {
  lookup(cli: AgentCli, runtime?: Partial<CliRuntimeSettings>): Promise<CliExecutableLookup>
  // Whether a remembered path is still there; null when this process cannot
  // tell (a path inside a WSL distribution), so the path is trusted.
  stillThere(path: string, runtime?: Partial<CliRuntimeSettings>): Promise<boolean | null>
}): CliExecutableResolver {
  const resolved = new Map<string, { cli: AgentCli; found: Promise<CliExecutableLookup> }>()
  const keyFor = (cli: AgentCli, runtime?: Partial<CliRuntimeSettings>) =>
    JSON.stringify([cli, runtimeHostId(runtime), typeof runtime?.command === 'string' ? runtime.command.trim() : ''])
  return {
    async resolve(cli, runtime) {
      const key = keyFor(cli, runtime)
      const known = resolved.get(key)
      if (known) {
        const found = await known.found.catch(() => null)
        if (found?.path && (await deps.stillThere(found.path, runtime).catch(() => false)) !== false) return found
        // Only the entry this call read is dropped: a newer lookup stays.
        if (resolved.get(key) === known) resolved.delete(key)
      }
      const entry = { cli, found: deps.lookup(cli, runtime) }
      resolved.set(key, entry)
      const found = await entry.found.catch((error: unknown) => {
        if (resolved.get(key) === entry) resolved.delete(key)
        throw error
      })
      // "Not found" is not remembered: the next start looks again, so a CLI
      // installed from a terminal is picked up without a refresh.
      if (!found.path && resolved.get(key) === entry) resolved.delete(key)
      return found
    },
    invalidate(cli) {
      if (!cli) resolved.clear()
      else for (const [key, entry] of resolved) if (entry.cli === cli) resolved.delete(key)
    },
  }
}

/** Where a program is on this machine, by the same lookup that the version probe makes, without running it. */
export async function findProgram(
  binary: string,
  env: NodeJS.ProcessEnv = defaultProbeEnv(),
): Promise<CliExecutableLookup> {
  if (process.platform === 'win32') return { path: await resolveWindowsCommand(binary, env), error: null }
  const loginPath = await loginShellPath.resolve(env)
  const path = await findExecutable(binary, searchDirectories(loginPath, env.PATH))
  return {
    path,
    error: path || loginPath !== null ? null : copy.main.cliRuntimeInstall.noLoginShellAnsweredWith,
  }
}

const cliExecutables = createCliExecutableResolver({
  async lookup(cli, runtime) {
    const manifest = getPluginManifest(cli)
    if (!manifest) return { path: null, error: copy.main.cliRuntimeInstall.noPluginManifestFoundFor(cli) }
    const target = resolveInstallPlatform(process.platform, runtimeHostId(runtime))
    if (target !== 'wsl') return findProgram(resolveBinary(manifest, runtime), defaultProbeEnv())
    const detection = await detectCli(cli, runtime)
    return { path: detection.installed ? detection.resolvedPath : null, error: detection.error }
  },
  async stillThere(path, runtime) {
    if (resolveInstallPlatform(process.platform, runtimeHostId(runtime)) === 'wsl') return null
    return access(path, fsConstants.X_OK).then(
      () => true,
      () => false,
    )
  },
})

/** The path a chat's child for `cli` is started from; see createCliExecutableResolver. */
export function resolveCliExecutable(
  cli: AgentCli,
  runtime?: Partial<CliRuntimeSettings>,
): Promise<CliExecutableLookup> {
  return cliExecutables.resolve(cli, runtime)
}

/** Forget where `cli` (or every CLI) lives: its process could not be started from there. */
export function invalidateCliExecutable(cli?: AgentCli): void {
  cliExecutables.invalidate(cli)
}

// Looked up with the environment the install itself runs with: the app brings
// its own npm for a person who has no Node, and an npm method must not read as
// unavailable to exactly that person.
async function prerequisiteAvailable(
  requires: string,
  target: PluginInstallPlatform,
  distro: string | null,
): Promise<boolean> {
  try {
    const env = defaultProbeEnv()
    if (target === 'win32') return (await resolveWindowsCommand(requires, env)) !== null
    // The person's own shell first: Homebrew's PATH line is usually in a zsh
    // profile, which the login bash below never reads.
    if (target !== 'wsl') {
      const loginPath = await loginShellPath.resolve(env)
      if (await findExecutable(requires, searchDirectories(loginPath, env.PATH))) return true
    }
    const outcome = await runDescriptor(buildExistsDescriptor({ binary: requires, target, distro }), undefined, env)
    return outcome.code !== NOT_FOUND_EXIT
  } catch {
    return false
  }
}

function selectInstallMethods(manifest: PluginManifest, target: PluginInstallPlatform): PluginInstallMethod[] {
  return manifest.install?.[target] ?? []
}

export async function cliInstallMethods(
  cli: AgentCli,
  runtime?: Partial<CliRuntimeSettings>,
): Promise<CliInstallMethodInfo[]> {
  const manifest = getPluginManifest(cli)
  if (!manifest) return []
  const target = resolveInstallPlatform(process.platform, runtime?.hostId)
  const distro = await wslDistroFor(target, runtime?.hostId)
  const methods = selectInstallMethods(manifest, target)
  const infos = await Promise.all(
    methods.map(async (method): Promise<CliInstallMethodInfo> => {
      const available = method.requires ? await prerequisiteAvailable(method.requires, target, distro) : true
      return {
        id: method.id,
        label: method.label,
        available,
        needs: available ? null : (method.requires ?? null),
        recommended: method.recommended ?? false,
        commandPreview: method.shell,
        platform: target,
      }
    }),
  )
  return infos
}

/** An install or update that did not happen, with what is known of the CLI it was for. */
function notRun(cli: AgentCli, error: string, found: ReturnType<typeof parseProbeOutput> = ABSENT): CliInstallResult {
  const { installed, version, resolvedPath } = found
  return { ok: false, cli, installed, version, resolvedPath, log: '', error }
}

/**
 * Run one install or update command and detect the CLI again once it has
 * finished, so the result carries the version the command left on PATH.
 */
async function runAndDetect(input: {
  cli: AgentCli
  runtime: Partial<CliRuntimeSettings> | undefined
  /** What the person reads as the command; `descriptor` is what runs. */
  command: string
  descriptor: SpawnDescriptor
  onData: ((chunk: string) => void) | undefined
  env?: NodeJS.ProcessEnv
  exited: (code: number, log: string) => string
  notFound: string
}): Promise<CliInstallResult> {
  const { cli, runtime, onData } = input
  let log = ''
  const capture = (chunk: string): void => {
    log += chunk
    onData?.(chunk)
  }
  capture(`$ ${input.command}\n`)
  // With the managed node/npm on PATH, so an npm-based installer works without
  // a user Node and the resulting binary is discoverable. Falls back to the
  // user's PATH when no managed runtime is vendored.
  const env = input.env ?? managedInstallEnv() ?? undefined
  let runError: string | null = null
  let exitCode: number | undefined
  try {
    const outcome = await runDescriptor(input.descriptor, capture, env)
    if (outcome.code !== 0) {
      exitCode = outcome.code
      runError = input.exited(outcome.code, log)
    }
  } catch (error) {
    runError = errorMessage(error)
  }
  // Detected again whatever the exit code: some installers report a non-zero
  // exit while still placing the binary (e.g. PATH advisories). Against a
  // freshly asked login PATH, since an installer may have just added to it.
  invalidateLoginShellPath()
  const { installed, version, resolvedPath } = await detectCli(cli, runtime, env, { force: true })
  const error = runError ?? (installed ? null : input.notFound)
  return {
    ok: error === null,
    cli,
    installed,
    version,
    resolvedPath,
    log,
    error,
    ...(exitCode === undefined ? {} : { exitCode }),
  }
}

// An installer waits on downloads, so its deadline is generous. Without one, an
// installer that never ends would keep its row installing until the app quit.
const INSTALL_TIMEOUT_MS = 15 * 60_000

/** What an install runs with. `directories` is its PATH, where this app sets it. */
type InstallEnvironment = { env: Record<string, string> | undefined; directories: string[] | null }

/** How one install command is run: its script, its descriptor and its environment. */
type InstallRun = InstallEnvironment & { script: string; descriptor: SpawnDescriptor }

/**
 * On macOS and Linux an install runs with what the person's own terminal has:
 * their PATH, their proxy and their certificates. `ownNpm` puts the app's npm,
 * which installs into a folder of its own, in front of theirs.
 */
async function installEnvironment(target: PluginInstallPlatform, ownNpm = false): Promise<InstallEnvironment> {
  if (target === 'win32' || target === 'wsl') return { env: managedInstallEnv() ?? undefined, directories: null }
  const { env, directories } = await updateEnvironment()
  const shims = ownNpm ? ensureManagedRuntimeShims(currentRuntimeEnv()) : null
  const path = shims ? [shims.shimDir, shims.prefixBinDir, ...directories] : directories
  return { env: { ...env, PATH: path.join(':') }, directories: path }
}

async function installRun(
  shell: string,
  target: PluginInstallPlatform,
  distro: string | null,
  ownNpm = false,
): Promise<InstallRun> {
  // A pipe answers for its last command, so `curl … | bash` with no network
  // exits 0 having run nothing. With pipefail the download's failure is the
  // command's. `sh` in a WSL distribution may not know the option.
  // not-copy: a line of a shell script
  const script = isPosixTarget(target) ? `(set -o pipefail) 2>/dev/null && set -o pipefail\n${shell}` : shell
  const descriptor = buildInstallDescriptor({ shell: script, target, distro })
  const environment = await installEnvironment(target, ownNpm)
  if (!environment.directories) return { script, descriptor, ...environment }
  // Not a login shell: its profiles would put their own folders in front again.
  return { script, descriptor: { ...descriptor, args: ['-c', script] }, ...environment }
}

/**
 * The folders that installers put a program in, whether or not the person's
 * PATH has them. A new computer's often lacks `~/.local/bin`, where Claude
 * Code's own installer puts it, and the installer then only advises adding it.
 * What is found there is handed back with its path, which the client keeps as
 * the CLI's command, so it runs all the same.
 */
function withInstallFolders(env: NodeJS.ProcessEnv, binary: string): NodeJS.ProcessEnv {
  const home = homedir()
  const folders = [join(home, '.local', 'bin'), join(home, `.${binary}`, 'bin'), join(home, 'bin')]
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
  return { ...env, [key]: [env[key] ?? '', ...folders].filter(Boolean).join(delimiter) }
}

/** Whether the program that an install left starts at all. A slow one is given the benefit of the doubt. */
async function startsAfterInstall(
  manifest: PluginManifest,
  resolvedPath: string,
  hostId: string | null | undefined,
  run: InstallEnvironment,
): Promise<{ starts: boolean; printed: string }> {
  const args = manifest.detect?.versionArgs ?? ['--version']
  const outcome = run.directories
    ? await runDescriptor({ file: resolvedPath, args }, undefined, run.env, PROBE_TIMEOUT_MS)
    : await runCliCommand({ binary: resolvedPath, args, hostId, timeoutMs: PROBE_TIMEOUT_MS })
  return {
    starts: outcome.code === 0 || outcome.timedOut,
    printed: [outcome.stdout, outcome.stderr].filter((text) => text.trim()).join('\n'),
  }
}

/** The CLI that an install left, and whether it starts; null for one that is not there. */
async function findInstalled(
  manifest: PluginManifest,
  cli: AgentCli,
  runtime: Partial<CliRuntimeSettings> | undefined,
  run: InstallEnvironment,
): Promise<{ found: CliDetectResult; start: { starts: boolean; printed: string } | null }> {
  const lookIn = withInstallFolders(run.env ?? process.env, manifest.binary)
  const found = await detectCli(cli, runtime, lookIn, { force: true })
  const start =
    found.installed && found.resolvedPath
      ? await startsAfterInstall(manifest, found.resolvedPath, runtime?.hostId, run)
      : null
  return { found, start }
}

/**
 * Look for a CLI as an install does when it ends, for a person who ran the
 * command themselves: in the same folders, on a freshly asked PATH, and only
 * one that starts counts as installed.
 */
export async function detectCliAfterInstall(
  cli: AgentCli,
  runtime?: Partial<CliRuntimeSettings>,
): Promise<CliDetectResult> {
  const manifest = getPluginManifest(cli)
  if (!manifest || isCustomAgentCli(cli)) return detectCli(cli, runtime)
  invalidateLoginShellPath()
  const target = resolveInstallPlatform(process.platform, runtime?.hostId)
  let { found, start } = await findInstalled(manifest, cli, runtime, await installEnvironment(target))
  // One that the app's own npm installed may need the app's own Node to start.
  if (start?.starts !== true && isPosixTarget(target) && target !== 'wsl') {
    const own = await findInstalled(manifest, cli, runtime, await installEnvironment(target, true))
    if (own.start?.starts) ({ found, start } = own)
  }
  return start?.starts === false ? { ...found, installed: false, version: null, doesNotStart: true } : found
}

export async function installCli(
  input: CliInstallInput,
  runtime: Partial<CliRuntimeSettings> | undefined,
  onData?: (chunk: string) => void,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<CliInstallResult> {
  // Asked here rather than where a client's call arrives, so that no way in goes around it.
  const refused = agentPolicyRefusal(input.cli) ?? installsRefusal()
  if (refused) return notRun(input.cli, refused)
  const manifest = getPluginManifest(input.cli)
  if (!manifest) return notRun(input.cli, copy.main.cliRuntimeInstall.noPluginManifestFoundFor(input.cli))
  const target = resolveInstallPlatform(process.platform, runtime?.hostId)
  const distro = await wslDistroFor(target, runtime?.hostId)
  const method = selectInstallMethods(manifest, target).find((entry) => entry.id === input.methodId)
  if (!method) {
    return notRun(input.cli, copy.main.cliRuntimeInstall.noInstallMethodForOn(input.methodId, input.cli, target))
  }
  const { signal, timeoutMs = INSTALL_TIMEOUT_MS } = options
  let log = ''
  const capture = (chunk: string): void => {
    log += chunk
    onData?.(chunk)
  }
  const execute = (run: InstallRun): Promise<WslGroupOutcome> => {
    capture(`$ ${method.shell}\n`)
    if (target === 'wsl')
      return runInWslGroup(distro ?? knownDefaultWslDistro(), run.script, {
        onData: capture,
        timeoutMs,
        ...(run.env ? { env: run.env } : {}),
        ...(signal ? { signal } : {}),
      })
    return runSpawnDescriptor(run.descriptor, {
      onData: capture,
      env: run.env,
      timeoutMs,
      // Its own process group, so that stopping it stops what it started too.
      detached: process.platform !== 'win32',
      ...(signal ? { signal } : {}),
    })
  }
  const stopped = (): CliInstallResult => ({ ...notRun(input.cli, ''), error: null, log, cancelled: true })

  let run = await installRun(method.shell, target, distro)
  if (signal?.aborted) return stopped()
  let outcome = await execute(run)
  // The person's own npm often may not write to its folder, or has a Node that
  // is too old. The app's npm has neither trouble, so it gets a try by itself.
  if (
    !outcome.aborted &&
    !outcome.timedOut &&
    outcome.code !== 0 &&
    run.directories &&
    method.requires === 'npm' &&
    npmCannotWorkHere(log) &&
    ensureManagedRuntimeShims(currentRuntimeEnv())
  ) {
    capture(`\n${copy.main.cliRuntimeInstall.tryingOwnNpm}\n`)
    run = await installRun(method.shell, target, distro, true)
    outcome = await execute(run)
  }
  if (outcome.leftRunning)
    return {
      ...notRun(input.cli, copy.main.cliRuntimeInstall.installerLeftRunning),
      log,
      problem: 'left_running',
    }
  if (outcome.aborted) return stopped()
  // The command that could not even start printed nothing itself.
  if (outcome.spawnFailed) capture(`${outcome.stderr}\n`)

  // Detected again whatever the exit code: some installers report a non-zero
  // exit while still placing the binary (e.g. PATH advisories). Against a
  // freshly asked login PATH, since an installer may have just added to it.
  invalidateLoginShellPath()
  const { found, start } = await findInstalled(manifest, input.cli, runtime, run)
  const doesNotStart = start?.starts === false
  if (doesNotStart && start.printed) capture(`\n${start.printed}\n`)
  const error = outcome.timedOut
    ? copy.main.cliRuntimeInstall.installTookTooLong
    : outcome.code !== 0
      ? copy.main.cliRuntimeInstall.installCommandExitedWithCode(outcome.code)
      : doesNotStart
        ? copy.main.cliRuntimeInstall.installedButDoesNotStart
        : found.installed
          ? null
          : copy.main.cliRuntimeInstall.cLINotFoundOnPATH
  const installed = found.installed && !doesNotStart
  const result: CliInstallResult = {
    ok: error === null,
    cli: input.cli,
    installed,
    version: doesNotStart ? null : found.version,
    resolvedPath: found.resolvedPath,
    log,
    error,
  }
  if (result.ok) return result
  return {
    ...result,
    failure: cliRunFailure(input.cli, `${error}\n${log}`),
    ...(installed
      ? {}
      : { problem: cliInstallProblem({ printed: log, code: outcome.code, timedOut: outcome.timedOut, doesNotStart }) }),
  }
}

// Why an update failed, in the words of the command that failed. "Exited with
// code 1" alone names no cause, and the person reading it is in Settings, not
// in the terminal the command printed to: npm's EACCES, an updater refusing to
// touch a copy it did not install, a network error all used to read the same.
// The banner line (`$ …`) is what ran, not what it said, so it is left out.
export function updateFailure(code: number, log: string): string {
  // Without colour and cursor escapes or the OSC 8 hyperlinks some CLIs print,
  // and a progress bar as its last frame.
  const said = ansiPlainText(log)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('$ '))
    .slice(-3)
    .join(' ')
  return copy.main.cliRuntimeInstall.updateCommandExitedWithCode(code, said)
}

// Builds the descriptor that runs the CLI's own updater: the resolved binary
// with the manifest `update.args`, in the target shell so PATH resolution
// matches detection and terminal launches.
export function buildUpdateDescriptor(input: {
  binary: string
  args: string[]
  target: PluginInstallPlatform
  distro?: string | null
}): SpawnDescriptor {
  const { binary, args, target, distro } = input
  if (isPosixTarget(target)) {
    return shellDescriptorForScript(target, [binary, ...args].map(posixSingleQuote).join(' '), distro)
  }
  return shellDescriptorForScript(target, `& ${[binary, ...args].map(powerShellSingleQuoted).join(' ')}`)
}

async function runCliUpdate(
  cli: AgentCli,
  runtime: Partial<CliRuntimeSettings> | undefined,
  command: string,
  descriptor: SpawnDescriptor,
  onData?: (chunk: string) => void,
  env?: NodeJS.ProcessEnv,
): Promise<CliInstallResult> {
  const notFound = copy.main.cliRuntimeInstall.cLINotFoundOnPATH2
  const result = await runAndDetect({ cli, runtime, command, descriptor, onData, env, exited: updateFailure, notFound })
  return { ...result, outcome: result.ok ? 'updated' : 'failed', command }
}

// Update an installed CLI: detect it, ask its registry for the newest version
// (an update already done is said, not run), run the update that fits where
// it lives, and detect it again. A run that leaves the version where it was is
// not a success: "still out of date" names what happened, where a green
// "updated" would hide it.
export async function updateCli(
  cli: AgentCli,
  runtime: Partial<CliRuntimeSettings> | undefined,
  onData?: (chunk: string) => void,
  deps: { latestVersion?: (packageName: string) => Promise<string | null> } = {},
): Promise<CliInstallResult> {
  const refused = agentPolicyRefusal(cli) ?? installsRefusal()
  if (refused) return { ...notRun(cli, refused), outcome: 'failed' }
  const manifest = getPluginManifest(cli)
  if (!manifest) {
    return { ...notRun(cli, copy.main.cliRuntimeInstall.noPluginManifestFoundFor(cli)), outcome: 'failed' }
  }
  const target = resolveInstallPlatform(process.platform, runtime?.hostId)
  const before = await detectCli(cli, runtime, undefined, { force: true })
  if (!before.installed) {
    return {
      ...notRun(cli, before.error ?? copy.main.cliRuntimeInstall.isNotInstalledHereSo(manifest.displayName)),
      outcome: 'failed',
      ...(before.error ? {} : { failure: { kind: 'cli_missing' as const, retryable: false, cli } }),
    }
  }
  const packageName = manifest.package?.npm ?? null
  const latestVersion = deps.latestVersion ?? ((name: string) => fetchNpmLatestVersion(name, { force: true }))
  const latest = packageName ? await latestVersion(packageName).catch(() => null) : null
  const ahead = compareSemver(before.version, latest)
  if (ahead !== null && ahead >= 0) {
    return {
      ok: true,
      cli,
      installed: true,
      version: before.version,
      resolvedPath: before.resolvedPath,
      log: '',
      error: null,
      outcome: 'up_to_date',
      previousVersion: before.version,
      latestVersion: latest,
    }
  }
  const result =
    (target === 'darwin' || target === 'linux') && before.resolvedPath
      ? await updateHostCli(cli, manifest, runtime, before, onData)
      : await updateCliThroughShell(cli, manifest, target, runtime, before, onData)
  return settleUpdate(manifest.displayName, before, latest, result)
}

/**
 * What an update that ran comes to, from the versions before and after it.
 * Exported for its tests.
 */
export function settleUpdate(
  displayName: string,
  before: Pick<CliDetectResult, 'version'>,
  latest: string | null,
  result: CliInstallResult,
): CliInstallResult {
  const settled: CliInstallResult = { ...result, previousVersion: before.version, latestVersion: latest }
  if (result.outcome === 'manual') return settled
  if (!result.ok)
    return {
      ...settled,
      outcome: result.outcome ?? 'failed',
      failure: result.failure ?? cliRunFailure(result.cli, `${result.error ?? ''}\n${result.log}`),
    }
  const moved = compareSemver(result.version, before.version)
  const stillBehind = compareSemver(result.version, latest)
  if (moved !== null && moved > 0) return { ...settled, outcome: 'updated' }
  if (moved === null && result.version?.trim() !== before.version?.trim()) return { ...settled, outcome: 'updated' }
  // It ran, said nothing went wrong, and the version is the one it started at.
  const at = result.version ?? before.version
  return {
    ...settled,
    ok: false,
    outcome: 'unchanged',
    error:
      stillBehind !== null && stillBehind < 0
        ? copy.main.cliRuntimeInstall.isStillAtAfterThe(displayName, at, latest)
        : copy.main.cliRuntimeInstall.isStillAtAfterThe2(displayName, at),
    failure: { kind: 'cli_outdated', retryable: true, cli: result.cli },
  }
}

/**
 * What kind of failure an install or update that ran came to, from what it
 * printed: a network it could not reach, else unknown. Exported for its tests.
 */
export function cliRunFailure(cli: AgentCli, printed: string): AgentFailure {
  if (
    /\b(?:ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|could not resolve host|network is unreachable|failed to connect/i.test(
      printed,
    )
  )
    return { kind: 'unreachable', retryable: true, cli }
  return { kind: 'unknown', retryable: true, cli }
}

/** The PATH an update runs with: the person's login PATH, then the app's own node and npm. */
async function updateEnvironment(): Promise<{ env: Record<string, string>; directories: string[] }> {
  const base = managedInstallEnv() ?? stringProcessEnv()
  const loginPath = await loginShellPath.resolve(base)
  const directories = searchDirectories(loginPath, base.PATH)
  return {
    env: withLoginShellEnv({ ...base, PATH: directories.join(':') }, lastKnownLoginShellEnv()),
    directories,
  }
}

function manualResult(
  cli: AgentCli,
  before: CliDetectResult,
  command: string | null,
  reason: string,
): CliInstallResult {
  return { ...notRun(cli, reason, before), outcome: 'manual', manualCommand: command }
}

// macOS and Linux: the file detection found, updated by whatever put it there
// (planCliUpdate), run as a program with its arguments rather than a shell
// line, so the person's shell, and which shell that is, has no say in it.
async function updateHostCli(
  cli: AgentCli,
  manifest: PluginManifest,
  runtime: Partial<CliRuntimeSettings> | undefined,
  before: CliDetectResult,
  onData?: (chunk: string) => void,
): Promise<CliInstallResult> {
  const resolvedPath = before.resolvedPath!
  const plan = planCliUpdate({
    cli,
    manifest,
    resolvedPath,
    realPath: localCliInstallFs.realPath(resolvedPath),
    fs: localCliInstallFs,
  })
  if (plan.kind === 'manual') return manualResult(cli, before, plan.command, plan.reason)
  const { env, directories } = await updateEnvironment()
  const file =
    'path' in plan.executable ? plan.executable.path : await findExecutable(plan.executable.onPath, directories)
  if (!file) {
    const tool = 'onPath' in plan.executable ? plan.executable.onPath : plan.command
    return manualResult(
      cli,
      before,
      plan.command,
      copy.main.cliRuntimeInstall.couldNotFindOnYour(STUDIO_PRODUCT_NAME, tool),
    )
  }
  const runEnv = { ...env, ...plan.env }
  if (plan.requiresSubcommand) {
    const help = await runDescriptor({ file, args: ['--help'] }, undefined, runEnv, PROBE_TIMEOUT_MS)
    if (!helpListsSubcommand(`${help.stdout}\n${help.stderr}`, plan.requiresSubcommand)) {
      return manualResult(
        cli,
        before,
        plan.fallbackCommand ?? null,
        copy.main.cliRuntimeInstall.cannotUpdateItself(manifest.displayName, before.version),
      )
    }
  }
  return runCliUpdate(cli, runtime, plan.command, { file, args: plan.args }, onData, runEnv)
}

// Windows and WSL: where the manifest declares an `update` spec the CLI's own
// updater runs; otherwise the manager that installed it updates it
// (chooseCliUpdateCommand), and when none can be named the install spec is
// re-run. A Mac or Linux machine reads where the file lives instead
// (updateHostCli).
async function updateCliThroughShell(
  cli: AgentCli,
  manifest: PluginManifest,
  target: PluginInstallPlatform,
  runtime: Partial<CliRuntimeSettings> | undefined,
  before: CliDetectResult,
  onData?: (chunk: string) => void,
): Promise<CliInstallResult> {
  const distro = await wslDistroFor(target, runtime?.hostId)
  // A WSL distribution's files are not read from here.
  const fs = target === 'wsl' ? null : localCliInstallFs
  const resolvedBefore = before.resolvedPath
  const realBefore = resolvedBefore && fs ? fs.realPath(resolvedBefore) : null
  const updateItself = (args: string[]): Promise<CliInstallResult> => {
    const binary = resolveBinary(manifest, runtime)
    const descriptor = buildUpdateDescriptor({ binary, args, target, distro })
    return runCliUpdate(cli, runtime, [binary, ...args].join(' '), descriptor, onData)
  }

  if (manifest.update?.args?.length) {
    // WinGet's install is WinGet's to move, whatever updater the CLI declares.
    if (target === 'win32' && installedByWinGet(resolvedBefore, realBefore)) {
      return notRun(
        cli,
        copy.main.cliRuntimeInstall.atWasInstalledWithWinGet(manifest.displayName, resolvedBefore),
        before,
      )
    }
    return updateItself(manifest.update.args)
  }

  // No updater that is right for every install: update through whatever put
  // the binary where it is — brew under Homebrew, npm into the prefix npm
  // installed it under, the CLI's own updater for a vendor-script install.
  // Updating through anything else leaves the original copy ahead on PATH,
  // so the update would look like it did nothing. `brew install` on an
  // installed formula is a no-op, so brew upgrade is the only path that
  // actually moves a Homebrew-installed CLI forward.
  const chosen = chooseCliUpdateCommand({ manifest, resolvedPath: resolvedBefore, fs })
  if (chosen?.kind === 'cli-updater' && manifest.selfUpdate?.args?.length) {
    return updateItself(manifest.selfUpdate.args)
  }
  if (chosen && (chosen.kind === 'brew' || chosen.kind === 'npm')) {
    return runCliUpdate(
      cli,
      runtime,
      chosen.command,
      buildInstallDescriptor({ shell: chosen.command, target, distro }),
      onData,
    )
  }
  // A package manager Studio does not drive put it there. Re-running an
  // install method would add a second copy beside it, so say whose it is.
  // Homebrew is one too when the manifest names no formula or cask to upgrade:
  // Grok's cask re-installed by its vendor script lands a second Grok in
  // ~/.grok/bin, and Homebrew's stays where it was.
  // not-copy: the name of a package manager, which the sentence takes as a name.
  const manager =
    foreignPackageManager(resolvedBefore, realBefore) ??
    (installedByHomebrew(resolvedBefore, realBefore) ? 'Homebrew' : null)
  if (manager) {
    return notRun(
      cli,
      copy.main.cliRuntimeInstall.atWasInstalledWithUpdate(manifest.displayName, resolvedBefore, manager),
      before,
    )
  }

  const methods = await cliInstallMethods(cli, runtime)
  const method =
    methods.find((entry) => entry.recommended && entry.available) ??
    methods.find((entry) => entry.available) ??
    methods[0]
  if (!method) return notRun(cli, copy.main.cliRuntimeInstall.noUpdatePathForOn(cli, target))
  return installCli({ cli, methodId: method.id }, runtime, onData)
}

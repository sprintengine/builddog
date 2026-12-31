// Text generation in the main process: the person's own agent CLI, headless,
// one shot, under the login it already holds. Four jobs run on it: the chat
// title, the title and description the chat's "Create PR" button drafts, the
// commit message the Git panel drafts, and a module's free-text prompt
// (module-text-generation.ts).
//
// What every call guarantees:
//   - no API key is read or forwarded — the Anthropic key/base-URL variables
//     are stripped so `claude` binds its own subscription login, exactly as
//     the conversation provider does;
//   - a fresh process, no session, no transcript, tools off, read-only;
//   - the CLI runs in a scratch directory, never the checkout, so no CLAUDE.md
//     or AGENTS.md rides along and nothing is read from the project;
//   - failure is a typed `{ ok: false }`, never a throw — the caller keeps
//     what it had.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { CliDetectResult } from '../../shared/electron-api'
import { LOCAL_HOST_ID, type ExecutionHostId } from '../../shared/execution-host'
import {
  CHAT_TITLE_OUTPUT_SCHEMA,
  buildChatTitlePrompt,
  readChatTitleOutput,
  sanitizeGeneratedChatTitle,
} from '../../shared/text-generation/chat-title'
import {
  COMMIT_MESSAGE_OUTPUT_SCHEMA,
  buildCommitMessagePrompt,
  commitMessageIsConventional,
  readCommitMessageOutput,
} from '../../shared/text-generation/commit-message'
import {
  DEFAULT_TEXT_GENERATION_TIMEOUT_MS,
  type ChatTitleRequest,
  type CommitMessageRequest,
  type CommitMessageResult,
  type PullRequestTextRequest,
  type PullRequestTextResult,
  type TextGenerationCliRuntimeOverrides,
  type TextGenerationEngine,
  type TextGenerationResult,
  supportsTextGeneration,
} from '../../shared/text-generation/contract'
import {
  PULL_REQUEST_TEXT_OUTPUT_SCHEMA,
  buildPullRequestTextPrompt,
  readPullRequestTextOutput,
} from '../../shared/text-generation/pull-request-text'
import { codexEnvFileRefusal, codexFolder } from '../codex-cap'
import { agentPolicyRefusal, withPolicyAgentEnv } from '../agent-policy'
import { privateSettingsFile, withPinnedVariables } from '../claude-pinned-settings'
import { detectAgentCliAvailability } from '../cli-availability'
import { defaultProbeEnv } from '../cli-runtime-install'
import { prepareAgentConfigLaunchEnv } from '../../server/platform/agent-config-dirs'
import { listPluginRegistryEntries } from '../plugin-registry-instance'
import { STRIPPED_ANTHROPIC_AUTH_ENV_KEYS } from '../providers/claude-agent-provider'
import {
  CLAUDE_TEXT_SETTINGS,
  claudeInvocation,
  codexInvocation,
  codexMcpListInvocation,
  codexTextPrompt,
  readClaudeErrorResult,
  readClaudeStructuredStdout,
  readClaudeTextStdout,
  readCodexEnabledMcpServers,
  readCodexTextUsage,
  type ClaudeTextAnswer,
} from './backends'
import { runCommand, type RunCommand } from './run-command'
import { hasClaudeManagedMcpConfig } from '../claude-managed-mcp'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

export type TextGenerationServiceDeps = {
  detect?: (cli: string, runtime?: { command?: string; hostId?: ExecutionHostId }) => Promise<CliDetectResult>
  run?: RunCommand
  env?: () => Record<string, string>
  /** Where scratch directories are made. Defaults to the OS temp dir. */
  scratchRoot?: string
  now?: () => number
  /** Whether an administrator's `managed-mcp.json` is installed; read from disk by default. */
  managedMcpConfig?: () => boolean
}

const SCRATCH_PREFIX = 'builddog-text-'
// `codex mcp list` only reads the config, and answers in about a second with
// servers configured; a listing slower than this is not worth the call's wait.
const CODEX_MCP_LIST_TIMEOUT_MS = 10_000

const words = copy.main.textGeneration.textGenerationService

type Failure = Extract<TextGenerationResult, { ok: false }>

function failed(code: Failure['code'], message: string): Failure {
  return { ok: false, code, message }
}

export async function generateChatTitle(
  /** `signal`: the app is closing, and the CLI is stopped. */
  request: ChatTitleRequest & { signal?: AbortSignal },
  deps: TextGenerationServiceDeps = {},
): Promise<TextGenerationResult> {
  return runStructuredJob(
    request,
    {
      prompt: buildChatTitlePrompt(request.prompt),
      schema: CHAT_TITLE_OUTPUT_SCHEMA,
      read: (answer) => sanitizeGeneratedChatTitle(readChatTitleOutput(answer)),
      nothing: words.returnedNoUsableTitle,
    },
    deps,
  )
}

/** The title and description of a pull request, drafted from the branch's commits and diff. */
export async function generatePullRequestText(
  request: PullRequestTextRequest,
  deps: TextGenerationServiceDeps = {},
): Promise<PullRequestTextResult> {
  return runStructuredJob(
    request,
    {
      prompt: buildPullRequestTextPrompt(request.input),
      schema: PULL_REQUEST_TEXT_OUTPUT_SCHEMA,
      read: readPullRequestTextOutput,
      nothing: words.returnedNoUsablePullRequestText,
    },
    deps,
  )
}

/**
 * A commit message for what is staged, drafted from the staged diff, the
 * repository's recent subjects and the person's writing style. Under
 * Conventional Commits a subject that is not one is a guardrail failure, so
 * the box keeps what the person had (`sanitizeCommitMessage` says why).
 */
export async function generateCommitMessage(
  request: CommitMessageRequest,
  deps: TextGenerationServiceDeps = {},
): Promise<CommitMessageResult> {
  const conventional = commitMessageIsConventional(request.input)
  return runStructuredJob(
    request,
    {
      prompt: buildCommitMessagePrompt(request.input),
      schema: COMMIT_MESSAGE_OUTPUT_SCHEMA,
      read: (answer) => readCommitMessageOutput(answer, { conventional }),
      nothing: conventional ? words.returnedNoUsableConventionalCommitsMessage : words.returnedNoUsableCommitMessage,
    },
    deps,
  )
}

/** What every call names: who answers, how it is found, and when it is given up on. */
type HeadlessCall = {
  /** The CLI, model and effort that answer; the CLI one with a headless backend. */
  engine: TextGenerationEngine
  cliRuntimes?: TextGenerationCliRuntimeOverrides | undefined
  timeoutMs?: number | undefined
  signal?: AbortSignal | undefined
}

/** One free-text call a module asked for (`getTextGenerationService`). */
export type HeadlessTextRequest = HeadlessCall & {
  prompt: string
  system?: string
  maxOutputTokens?: number
}

export type HeadlessTextResult =
  { ok: true; text: string; usage: ClaudeTextAnswer['usage']; model: string; ms: number } | Failure

/**
 * A prompt answered as free text by the person's own agent CLI, headless, with
 * every guarantee a title has: no API key, a scratch directory, one shot.
 * Claude Code answers on stdout with its tools off and the system prompt as its
 * own; Codex writes its last message to a file, reports its usage on its JSON
 * event stream, and reads the system prompt ahead of the prompt.
 * `maxOutputTokens` caps the answer through Claude Code's own output limit
 * (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`); Codex has no such setting, so a Codex call
 * ignores it.
 */
export async function generateHeadlessText(
  request: HeadlessTextRequest,
  deps: TextGenerationServiceDeps = {},
): Promise<HeadlessTextResult> {
  const { system, prompt, maxOutputTokens } = request
  const outcome = await runHeadless<ClaudeTextAnswer>(
    request,
    {
      prompt,
      system,
      maxOutputTokens,
      readClaude: readClaudeTextStdout,
      readCodex: (text, stdout) => (text.trim() ? { text, model: null, usage: readCodexTextUsage(stdout) } : null),
      nothing: words.returnedNoUsableAnswer,
    },
    deps,
  )
  if (!outcome.ok) return outcome
  const { text, usage, model } = outcome.value
  return { ok: true, text, usage, model: model ?? request.engine.model.trim(), ms: outcome.ms }
}

/** One call whose answer has to match `schema`, read through `read`. */
function runStructuredJob<T>(
  call: HeadlessCall,
  job: { prompt: string; schema: object; read: (answer: unknown) => T | null; nothing: HeadlessJob<T>['nothing'] },
  deps: TextGenerationServiceDeps,
) {
  const { read, ...rest } = job
  return runHeadless<T>(
    call,
    { ...rest, readClaude: (stdout) => read(readClaudeStructuredStdout(stdout)), readCodex: read },
    deps,
  )
}

type HeadlessJob<T> = {
  prompt: string
  system?: string | undefined
  maxOutputTokens?: number | undefined
  /** What the answer has to match; absent for free text. */
  schema?: object
  /** Claude's answer is on its stdout; Codex's is the last message it wrote to a file. */
  readClaude: (stdout: string) => T | null
  readCodex: (lastMessage: string, stdout: string) => T | null
  /** What a failed read says was missing: "<cli> returned no usable <thing>." */
  nothing: (cli: string) => string
}

/**
 * One headless call: resolve the CLI, run it in a scratch directory with the
 * prompt on stdin, and read its answer.
 */
async function runHeadless<T>(
  { engine, cliRuntimes, timeoutMs, signal }: HeadlessCall,
  job: HeadlessJob<T>,
  deps: TextGenerationServiceDeps,
): Promise<{ ok: true; value: T; ms: number } | Failure> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  const { cli, reasoning } = engine
  if (!supportsTextGeneration(cli)) return failed('unsupported', words.hasNoTextGenerationBackend(cli))
  const model = engine.model.trim()
  if (!model) return failed('unsupported', words.noModelWasChosenFor)
  const binary = await resolveBinary(cli, cliRuntimes, deps.detect ?? cachedDetect)
  if (!binary.ok) return binary
  if (signal?.aborted) return failed('cancelled', words.wasStopped(cli))

  const scratch = await mkdtemp(path.join(deps.scratchRoot ?? tmpdir(), SCRATCH_PREFIX))
  try {
    const env = engineEnv(cli, deps.env)
    const run = deps.run ?? runCommand
    const context = { cwd: scratch, env, ...(signal ? { signal } : {}) }
    // The deadline is the caller's for the whole call: Codex's MCP listing runs
    // ahead of the answer, so it is bounded by it and taken out of it, and a
    // title asked for in 90 s is never waited on for 100.
    const deadlineMs = timeoutMs ?? DEFAULT_TEXT_GENERATION_TIMEOUT_MS
    const schemaJson = job.schema && JSON.stringify(job.schema)
    const invocation = { binaryPath: binary.path, model, reasoning }
    let outcome: Awaited<ReturnType<RunCommand>>
    let value: T | null = null
    if (cli === 'codex') {
      const refused = codexEnvFileRefusal(codexFolder(env))
      if (refused) return failed('unavailable', refused)
      const outputPath = path.join(scratch, 'last-message.txt')
      const schemaPath = schemaJson && path.join(scratch, 'schema.json')
      if (schemaPath) await writeFile(schemaPath, schemaJson, 'utf8')
      await writeFile(outputPath, '', 'utf8')
      const mcpServersOff = await listCodexMcpServers(binary.path, run, context, deadlineMs)
      const leftMs = startedAt + deadlineMs - now()
      if (leftMs <= 0) return failed('timeout', words.didNotAnswerInTime(cli))
      outcome = await run({
        ...codexInvocation({ ...invocation, schemaPath, outputPath, mcpServersOff }),
        ...context,
        stdin: job.system ? codexTextPrompt(job.system, job.prompt) : job.prompt,
        timeoutMs: leftMs,
      })
      const failure = runFailure(cli, outcome)
      if (failure) return failure
      value = job.readCodex(await readFile(outputPath, 'utf8'), outcome.stdout)
    } else {
      if (job.maxOutputTokens !== undefined) env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(job.maxOutputTokens)
      const managedMcpConfig = (deps.managedMcpConfig ?? hasClaudeManagedMcpConfig)()
      const pinned = withPinnedVariables(cli, CLAUDE_TEXT_SETTINGS)
      outcome = await run({
        ...claudeInvocation({
          ...invocation,
          schemaJson,
          system: job.system,
          managedMcpConfig,
          ...(pinned ? { settingsFile: privateSettingsFile(JSON.stringify(pinned)) } : {}),
        }),
        ...context,
        stdin: job.prompt,
        timeoutMs: deadlineMs,
      })
      const failure = runFailure(cli, outcome)
      if (failure) return failure
      value = job.readClaude(outcome.stdout)
      const reason = value === null ? readClaudeErrorResult(outcome.stdout) : null
      if (reason) return failed('guardrail', words.answeredWithAnError(cli, lastLine(reason)))
    }
    if (value === null) return failed('guardrail', job.nothing(cli))
    return { ok: true, value, ms: now() - startedAt }
  } catch (error) {
    return failed('transport', errorMessage(error))
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  }
}

// The MCP servers the person's Codex config would start, so the call can turn
// each off by name. Listed afresh every call: a server added a minute ago is
// one a cached list would let start. Any failure (an older CLI without
// `mcp list --json`, a timeout, output that is not the list) is no names, and
// the call runs with plugins and apps off but the servers as configured,
// never a text generation that fails over a listing.
async function listCodexMcpServers(
  binaryPath: string,
  run: RunCommand,
  context: { cwd: string; env: Record<string, string>; signal?: AbortSignal },
  deadlineMs: number,
): Promise<string[]> {
  try {
    const outcome = await run({
      ...codexMcpListInvocation(binaryPath),
      ...context,
      stdin: '',
      timeoutMs: Math.min(CODEX_MCP_LIST_TIMEOUT_MS, deadlineMs),
    })
    if (outcome.code !== 0 || outcome.timedOut || outcome.spawnError) return []
    return readCodexEnabledMcpServers(outcome.stdout)
  } catch {
    return []
  }
}

// Detection through the same 60 s cache the launch pre-flight uses, so a
// title never pays for a fresh login-shell probe when a spawn moments ago
// already answered. Errored probes are absent from the map, which reads here
// as "could not be probed" — never as "not installed".
async function cachedDetect(
  cli: string,
  runtime?: { command?: string; hostId?: ExecutionHostId },
): Promise<CliDetectResult> {
  const base = {
    cli,
    binary: runtime?.command?.trim() || cli,
    version: null,
    resolvedPath: null,
    hostId: runtime?.hostId ?? LOCAL_HOST_ID,
  }
  const entry = listPluginRegistryEntries().find((candidate) => candidate.id === cli)
  if (!entry)
    return {
      ...base,
      installed: false,
      error: words.noPluginManifestFoundFor(cli),
    }
  const availability = await detectAgentCliAvailability(
    { cliRuntimes: runtime ? { [cli]: runtime } : undefined },
    { listEntries: () => [entry] },
  )
  const detected = availability[cli]
  if (!detected)
    return {
      ...base,
      binary: base.binary === cli ? entry.binary : base.binary,
      installed: false,
      error: words.theAvailabilityProbeFailed,
    }
  return {
    ...base,
    binary: base.binary === cli ? entry.binary : base.binary,
    installed: detected.installed,
    version: detected.version,
    resolvedPath: detected.resolvedPath,
    error: null,
  }
}

async function resolveBinary(
  cli: string,
  cliRuntimes: TextGenerationCliRuntimeOverrides | undefined,
  detect: NonNullable<TextGenerationServiceDeps['detect']>,
): Promise<{ ok: true; path: string } | Failure> {
  // Every call comes through here, so the managed policy's list of CLIs holds
  // for a title, a draft and an extension's prompt as it does for a chat.
  const refused = agentPolicyRefusal(cli)
  if (refused) return failed('unavailable', refused)
  const detection = await detect(cli, cliRuntimes?.[cli])
  if (detection.error !== null) return failed('unavailable', words.couldNotBeProbed(cli, detection.error))
  if (!detection.installed) return failed('unavailable', words.isNotInstalledOnThis(cli))
  // The probe's absolute path is what the launch path executes too: it came
  // from the person's interactive shell, which is where a ~/.zshrc-only PATH
  // entry lives. A bare name is the last resort.
  const resolved = detection.resolvedPath?.trim()
  return { ok: true, path: resolved && path.isAbsolute(resolved) ? resolved : detection.binary }
}

// The launch PATH (managed runtime shims, the Studio CLI bin dir), minus the
// variables that would swing `claude` from its subscription login onto API
// billing or a third-party endpoint, plus thinking switched off. `--effort
// low` alone still lets `claude` spend ~1,700 thinking tokens on a title
// (measured 2026-09-08, claude 2.1.265: 10-23 s per call); with
// `MAX_THINKING_TOKENS=0` the same call answers in ~3 s with the same title.
// A title is a lookup, not a reasoning task. Codex has no such split; it
// inherits the same PATH untouched. The managed policy's variables are set
// last, as for a chat, so a pinned endpoint outlives the stripping.
function engineEnv(cli: string, readEnv: (() => Record<string, string>) | undefined): Record<string, string> {
  // The CLI runs as a chat's does, against its folder in BuildDog's own setup.
  const base = readEnv ? readEnv() : { ...stringEnv(defaultProbeEnv()), ...prepareAgentConfigLaunchEnv(cli) }
  if (cli !== 'claude-code') return withPolicyAgentEnv(cli, base)
  const next = { ...base }
  for (const key of STRIPPED_ANTHROPIC_AUTH_ENV_KEYS) delete next[key]
  next.MAX_THINKING_TOKENS = '0'
  return withPolicyAgentEnv(cli, next)
}

function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

function runFailure(cli: string, outcome: Awaited<ReturnType<RunCommand>>): Failure | null {
  if (outcome.cancelled) return failed('cancelled', words.wasStopped(cli))
  if (outcome.spawnError) return failed('unavailable', words.couldNotBeStarted(cli, outcome.spawnError))
  if (outcome.timedOut) return failed('timeout', words.didNotAnswerInTime(cli))
  if (outcome.overflowed) return failed('transport', words.printedFarMoreThanAn(cli))
  if (outcome.code !== 0) {
    // Claude's own reason is in its stdout envelope; stderr then carries at
    // most a wrapper's notice, and a bare stdout fallback is the raw JSON.
    const claudeReason = cli === 'codex' ? null : readClaudeErrorResult(outcome.stdout)
    if (claudeReason) return failed('transport', words.exitedWith(cli, outcome.code, lastLine(claudeReason)))
    const detail = outcome.stderr.trim() || outcome.stdout.trim()
    return failed(
      'transport',
      detail ? words.exitedWith(cli, outcome.code, failureReason(detail)) : words.exited(cli, outcome.code),
    )
  }
  return null
}

// The one line of a failed run worth keeping. Usually the last line, but
// `codex exec` prints a refused API request as `ERROR:` followed by the
// response body pretty-printed over several lines — the last line of that is
// a lone `}` — so the body's own message is read out instead. A refused model
// or effort level then names itself in the diagnostics log.
function failureReason(detail: string): string {
  const marker = detail.lastIndexOf('ERROR:')
  if (marker !== -1) {
    const reason = apiErrorMessage(detail.slice(marker + 'ERROR:'.length).trim())
    if (reason) return reason
  }
  return lastLine(detail)
}

function apiErrorMessage(body: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const { error, message } = parsed as { error?: unknown; message?: unknown }
  const nested = error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined
  const reason = typeof nested === 'string' ? nested : typeof message === 'string' ? message : null
  return reason?.trim() || null
}

function lastLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines[lines.length - 1] ?? text
}

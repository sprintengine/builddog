// What a Codex chat says when Codex could not load its configuration.
//
// The app-server reports a config.toml it cannot parse as "failed to load
// workspace requirements" or "failed to load configuration", which names
// neither the file nor the fault. Codex's own command line does name them
// ("Error loading configuration: Error parsing project config file
// /p/.codex/config.toml: TOML parse error at line 17 ... duplicate key"), so on
// that failure, and only then, this runs a cheap Codex command that loads the
// same configuration (`codex login status`: no network, no model) in the same
// folder with the same environment, and reads the cause out of what it
// prints. Codex's own parser is the judge of its own file; nothing here parses
// TOML.
//
// When the bad file holds a block this app writes (MCP servers or hooks,
// between its `# >>> ... managed` markers), the message says so: the fault may
// be the app's, and the block is safe to delete because the app writes it
// again.

import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

import { STUDIO_PRODUCT_NAME } from '../../shared/product-identity'
import { spawnCliHostChild } from './cli-host-child'
import { copy } from '../../shared/copy'

/** How long the probe may run before the failure goes out without its cause. */
export const CODEX_CONFIG_PROBE_TIMEOUT_MS = 5_000

/** The most of the probe's output that is kept; the cause is in the first lines. */
const PROBE_OUTPUT_LIMIT = 64 * 1024

// The app-server's words for a configuration it could not load. Narrow on
// purpose: anything else is not this failure and is left exactly as it is.
const CONFIG_LOAD_FAILURE =
  /\bfailed to (?:re)?load (?:workspace requirements|configuration|bootstrap configuration)\b|\bError loading config(?:uration|\.toml)\b/iu

// Codex's own sentence naming the file: "Error parsing project config file
// <path>: <detail>", also "project hooks config file", "Failed to read ...".
const CONFIG_FILE_ERROR =
  /\b(?:Error parsing|Error reading|Failed to read|Failed to parse) (?:[\w-]+ ){0,3}config file (.+?): ([^\n]*)/u

// The marker a block this app writes opens with, under any name it has had.
const APP_MANAGED_BLOCK = /^# >>> \S+ (?:mcp|agent-state hooks) managed\s*$/mu

/** Whether a turn's failure is Codex failing to load its configuration. */
export function isCodexConfigLoadFailure(message: string): boolean {
  return CONFIG_LOAD_FAILURE.test(message)
}

/** The file Codex could not read and why, from what Codex printed. */
export type CodexConfigCause = {
  path: string
  /** Codex's last word on it: `duplicate key`, `invalid type: ...`. */
  reason: string
  line: number | null
  /** The source line Codex pointed at, when it quoted one: `[mcp_servers.railway]`. */
  source: string | null
}

/** Reads the cause out of Codex's output; null when it names no config file. */
export function parseCodexConfigError(output: string): CodexConfigCause | null {
  const match = CONFIG_FILE_ERROR.exec(output)
  if (!match) return null
  const path = match[1]!.trim()
  const head = match[2]!.trim()
  const rest = output.slice(match.index + match[0].length)
  const toml = /TOML parse error at line (\d+), column \d+/u.exec(head)
  if (!toml) return { path, reason: head, line: null, source: null }
  // The snippet under a TOML parse error: a gutter, the quoted line, a caret
  // line, then the reason on a line of its own.
  //   |
  // 17 | [mcp_servers.railway]
  //   |              ^^^^^^^
  // duplicate key
  const lines = rest.split(/\r?\n/u)
  const quoted = lines.map((line) => /^\s*\d+\s*\|\s?(.*)$/u.exec(line)).find((found) => found !== null)
  const reason = lines.map((line) => line.trim()).find((line) => line !== '' && !/^(?:\d+\s*)?\|/u.test(line))
  return {
    path,
    reason: reason ?? copy.main.providers.codexConfigFailure.tOMLParseError,
    line: Number(toml[1]),
    source: quoted?.[1]?.trim() || null,
  }
}

/** One sentence naming the file and the fault, plus whose block is in it. */
export function codexConfigCauseMessage(cause: CodexConfigCause, holdsAppBlock: boolean): string {
  const where = cause.line !== null ? ` at line ${cause.line}` : ''
  const what = cause.source ? `${cause.reason} ${cause.source}` : cause.reason
  const lead = `Codex couldn't read ${cause.path}: ${what}${where}.`
  if (!holdsAppBlock) return lead
  return `${lead} ${STUDIO_PRODUCT_NAME} writes a managed block into this file, so the fault may be the app's: deleting the block between its \`# >>> … managed\` markers is safe, and ${STUDIO_PRODUCT_NAME} writes it again when it next syncs.`
}

/** What the probe printed, or null when it ran clean, failed to start or ran out of time. */
export type CodexConfigProbe = (input: {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
}) => Promise<string | null>

/** Runs `codex login status` where the chat's Codex runs and returns its output when it failed. */
export const probeCodexConfig: CodexConfigProbe = (input) =>
  new Promise((resolve) => {
    let output = ''
    let settled = false
    const done = (value: string | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    let child: ReturnType<typeof spawnCliHostChild>
    try {
      child = spawnCliHostChild(
        { command: input.command, args: ['login', 'status'], cwd: input.cwd, env: input.env, launch: null },
        {},
      )
    } catch {
      return resolve(null)
    }
    const timer = setTimeout(() => {
      child.kill()
      done(null)
    }, input.timeoutMs)
    const take = (chunk: Buffer) => {
      if (output.length < PROBE_OUTPUT_LIMIT) output += chunk.toString('utf8')
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.stdin.end()
    child.on('error', () => done(null))
    child.on('close', (code) => done(code === 0 ? null : output))
  })

async function readsAppBlock(path: string): Promise<boolean> {
  try {
    return APP_MANAGED_BLOCK.test(await readFile(path, 'utf8'))
  } catch {
    return false
  }
}

/**
 * The failure's words with the cause added, when it is a configuration Codex
 * could not load and the cause can be found; otherwise the message as it was.
 * `known` is Codex's own report already in hand (a `configWarning`, or the
 * failure itself when it carries the detail): the probe runs only without one.
 */
export type CodexConfigFailureInput = {
  message: string
  known?: string | null
  command: string | null
  cwd: string
  env: NodeJS.ProcessEnv
  probe?: CodexConfigProbe
  readAppBlock?: (path: string) => Promise<boolean>
  timeoutMs?: number
}

/**
 * The failure's words with the cause in them, and the file it is about
 * (absolute) when Codex named one, so the failure can carry it as its
 * `config_unreadable` path. `configLoad` says whether it was this failure at
 * all, named file or not.
 */
export async function explainCodexConfigFailure(
  input: CodexConfigFailureInput,
): Promise<{ message: string; configLoad: boolean; path: string | null }> {
  if (!isCodexConfigLoadFailure(input.message)) return { message: input.message, configLoad: false, path: null }
  let cause = parseCodexConfigError(input.message) ?? (input.known ? parseCodexConfigError(input.known) : null)
  const carried = cause !== null && parseCodexConfigError(input.message) !== null
  if (!cause && input.command) {
    const output = await (input.probe ?? probeCodexConfig)({
      command: input.command,
      cwd: input.cwd,
      env: input.env,
      timeoutMs: input.timeoutMs ?? CODEX_CONFIG_PROBE_TIMEOUT_MS,
    }).catch(() => null)
    cause = output ? parseCodexConfigError(output) : null
  }
  if (!cause) return { message: input.message, configLoad: true, path: null }
  const path = isAbsolute(cause.path) ? cause.path : join(input.cwd, cause.path)
  const explained = codexConfigCauseMessage(cause, await (input.readAppBlock ?? readsAppBlock)(path))
  // A failure that already carried the detail is said once, plainly; one that
  // named only the step keeps Codex's words ahead of the cause.
  if (carried) return { message: explained, configLoad: true, path }
  const lead = input.message.trim().replace(/[.:]?$/u, '.')
  return { message: `${lead} ${explained}`, configLoad: true, path }
}

/** The failure's words with the cause in them; see explainCodexConfigFailure. */
export async function explainCodexConfigLoadFailure(input: CodexConfigFailureInput): Promise<string> {
  return (await explainCodexConfigFailure(input)).message
}

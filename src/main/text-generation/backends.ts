// The per-CLI recipes for one headless, structured-output call: how each
// agent CLI is invoked so that it answers once, with tools off, in JSON that
// matches a schema, and how its answer is read back. Both recipes were
// verified against the installed CLIs on 2026-09-07.
//
// Pure: argv in, argv out; parsing takes strings. Spawning and temp files
// belong to the service, which is why the Codex recipe takes file paths.

export type TextInvocation = {
  file: string
  args: string[]
}

export type ClaudeInvocationInput = {
  binaryPath: string
  model: string
  reasoning?: string | undefined
  /** The output schema, already serialised; absent when the answer is free text. */
  schemaJson?: string | undefined
  /** The system prompt the call runs under instead of Claude Code's own. */
  system?: string | undefined
  /**
   * An administrator's `managed-mcp.json` is installed. Claude refuses
   * `--strict-mcp-config` beside it, and the file already keeps the person's
   * own MCP servers out, so the flag is left off.
   */
  managedMcpConfig?: boolean
  /** A file with the settings, where they hold a managed policy's variables (claude-pinned-settings.ts). */
  settingsFile?: string | undefined
}

// `claude -p` returns a JSON envelope: with `--json-schema` it carries the
// decoded object as `structured_output`, without one the text as `result`.
// Everything else on the line shuts a door a one-shot answer never needs open:
// no tools (so nothing executes, whatever the prompt says), no hooks, no
// skills, no MCP servers from the checkout. The prompt goes on stdin so a
// message containing shell metacharacters or a leading dash is never argv; the
// system prompt is one argv entry, never a shell word.
/** What a text call sets in Claude Code's settings. */
export const CLAUDE_TEXT_SETTINGS = { disableAllHooks: true }

export function claudeInvocation(input: ClaudeInvocationInput): TextInvocation {
  return {
    file: input.binaryPath,
    args: [
      '-p',
      '--output-format',
      'json',
      ...(input.schemaJson ? ['--json-schema', input.schemaJson] : []),
      '--model',
      input.model,
      ...(input.reasoning ? ['--effort', input.reasoning] : []),
      ...(input.system ? ['--system-prompt', input.system] : []),
      '--settings',
      input.settingsFile ?? JSON.stringify(CLAUDE_TEXT_SETTINGS),
      '--tools',
      '',
      '--disable-slash-commands',
      ...(input.managedMcpConfig ? [] : ['--strict-mcp-config']),
    ],
  }
}

/**
 * The result envelope in `claude -p --output-format json` stdout: one object,
 * or verbose mode's array with the result last. Null when stdout is neither.
 */
function claudeEnvelope(stdout: string): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  const envelope: unknown = Array.isArray(parsed) ? parsed.findLast((entry) => entry?.type === 'result') : parsed
  return envelope && typeof envelope === 'object' ? (envelope as Record<string, unknown>) : null
}

/**
 * The answer in `claude -p --output-format json` stdout, for any job: the
 * decoded `structured_output` when the schema was honoured, else the `result`
 * text. Null for an error envelope or stdout that is not JSON.
 */
export function readClaudeStructuredStdout(stdout: string): unknown {
  const envelope = claudeEnvelope(stdout)
  if (!envelope || envelope.is_error === true) return null
  if (envelope.structured_output !== undefined) return envelope.structured_output
  return envelope.result ?? null
}

/**
 * The CLI's own reason in a failed `claude -p --output-format json` call: the
 * `result` of an `is_error` envelope. Claude writes its reason there, not to
 * stderr, so stderr on a failed call holds at most a wrapper's notice and the
 * reason would otherwise be lost. Null when stdout is not such an envelope or
 * it gives no reason.
 */
export function readClaudeErrorResult(stdout: string): string | null {
  const envelope = claudeEnvelope(stdout)
  if (envelope?.is_error !== true || typeof envelope.result !== 'string') return null
  return envelope.result.trim() || null
}

/** What `claude -p --output-format json` says about one free-text call. */
export type ClaudeTextAnswer = {
  text: string
  /** The model that answered, as the CLI names it; null when it does not say. */
  model: string | null
  usage: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }
}

/**
 * The answer in a free-text call's stdout: the envelope's `result`, the model
 * its `modelUsage` names, and its `usage` by the turn-usage contract (fresh
 * input apart from the cache's reads and writes). Null for an error envelope
 * or stdout that is not JSON.
 */
export function readClaudeTextStdout(stdout: string): ClaudeTextAnswer | null {
  const envelope = claudeEnvelope(stdout)
  if (!envelope || envelope.is_error === true || typeof envelope.result !== 'string') return null
  const usage = envelope.usage && typeof envelope.usage === 'object' ? (envelope.usage as Record<string, unknown>) : {}
  const count = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
  const counts = {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheWriteTokens: count(usage.cache_creation_input_tokens),
  }
  const modelUsage =
    envelope.modelUsage && typeof envelope.modelUsage === 'object' ? Object.keys(envelope.modelUsage) : []
  return {
    text: envelope.result,
    model: modelUsage[0] ?? null,
    usage: Object.fromEntries(Object.entries(counts).filter(([, value]) => value !== undefined)),
  }
}

/**
 * The message Codex is sent for a call with a system prompt: `codex exec`
 * takes no system prompt of its own, so the instructions lead the message,
 * marked off from the prompt they govern.
 */
export function codexTextPrompt(system: string, prompt: string): string {
  // not-copy: This is the prompt that Codex reads as its input.
  return `Instructions for this task:\n${system}\n\n---\n\n${prompt}`
}

/**
 * What a `codex exec --json` call spent, by the turn-usage contract, summed
 * over its `turn.completed` events: Codex counts the cache's share inside its
 * input, so the fresh input is the rest. Empty when the stream says nothing.
 */
export function readCodexTextUsage(stdout: string): ClaudeTextAnswer['usage'] {
  let input = 0
  let cached = 0
  let output = 0
  let seen = false
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const event = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    if (event?.type !== 'turn.completed' || !event.usage || typeof event.usage !== 'object') continue
    const usage = event.usage as Record<string, unknown>
    const count = (value: unknown): number =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
    input += count(usage.input_tokens)
    cached += count(usage.cached_input_tokens)
    output += count(usage.output_tokens)
    seen = true
  }
  if (!seen) return {}
  return { inputTokens: Math.max(0, input - cached), outputTokens: output, cacheReadTokens: cached }
}

export type CodexInvocationInput = {
  binaryPath: string
  model: string
  reasoning?: string | undefined
  /** Where the service wrote the output schema; absent when the answer is free text. */
  schemaPath?: string | undefined
  /** Where Codex is told to write its last message: the answer. */
  outputPath: string
  /** The MCP servers the person's Codex config would start, turned off by name. */
  mcpServersOff?: readonly string[]
}

// `codex exec` has no JSON envelope on stdout, so the recipe asks it to write
// the last message to a file, validated against a schema file when there is
// one. A free-text call takes `--json` instead, whose event stream on stdout
// is where Codex says what the call spent. `--ephemeral` keeps the call out of
// the person's session history, `-s read-only` keeps the model's hands off the
// checkout, and `--skip-git-repo-check` lets it run from the scratch directory
// the service hands it. The trailing `-` reads the prompt from stdin. The
// person's MCP servers, plugins and apps stay off, as `--strict-mcp-config`
// keeps them off Claude (`codexNoMcpArgs`). There is no output cap: Codex's
// configuration has no key for one, and an unknown `-c` key is silently
// ignored, so passing one would only look like a cap.
export function codexInvocation(input: CodexInvocationInput): TextInvocation {
  return {
    file: input.binaryPath,
    args: [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '-s',
      'read-only',
      '--model',
      input.model,
      ...(input.reasoning ? ['-c', `model_reasoning_effort="${input.reasoning}"`] : []),
      ...codexNoMcpArgs(input.mcpServersOff),
      ...(input.schemaPath ? ['--output-schema', input.schemaPath] : ['--json']),
      '--output-last-message',
      input.outputPath,
      '-',
    ],
  }
}

// Plugins and apps bring MCP servers of their own, so both features are
// switched off outright. Codex has no flag that drops the configured servers:
// `mcp_servers={}` merges into the person's table rather than replacing it, so
// each server `codex mcp list` reported is turned off by name. Without this
// every server in ~/.codex/config.toml starts for a one-shot prompt, which is
// slow, can stall on a server waiting for a login, and hands a text prompt
// live tools.
const CODEX_NO_PLUGIN_ARGS = ['-c', 'features.plugins=false', '-c', 'features.apps=false']

function codexNoMcpArgs(mcpServersOff: readonly string[] = []): string[] {
  if (mcpServersOff.length === 0) return [...CODEX_NO_PLUGIN_ARGS]
  const table = mcpServersOff.map((name) => `${tomlKey(name)}={enabled=false}`).join(',')
  return [...CODEX_NO_PLUGIN_ARGS, '-c', `mcp_servers={${table}}`]
}

// One inline table rather than a `-c mcp_servers.<name>.enabled=false` per
// server: Codex splits a `-c` key on every dot, quoted or not, so a server
// named `my.server` would become a nested key, and a key it cannot read fails
// the whole call. A JSON string is a TOML basic string except for DEL, which
// TOML wants escaped (checked against codex-cli 0.161.0).
function tomlKey(name: string): string {
  return JSON.stringify(name).replaceAll('\u007f', '\\u007f')
}

/**
 * `codex mcp list --json` under the same plugin and app switches the call
 * itself runs with, so a server only a plugin brings is not listed.
 */
export function codexMcpListInvocation(binaryPath: string): TextInvocation {
  return { file: binaryPath, args: [...CODEX_NO_PLUGIN_ARGS, 'mcp', 'list', '--json'] }
}

/**
 * The names of the servers `codex mcp list --json` says are enabled. Empty for
 * stdout that is not the list it prints, so a CLI that cannot list leaves the
 * call to run as it did before rather than failing it.
 */
export function readCodexEnabledMcpServers(stdout: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((server: unknown) => {
    if (!server || typeof server !== 'object') return []
    const { name, enabled } = server as { name?: unknown; enabled?: unknown }
    return typeof name === 'string' && name && enabled === true ? [name] : []
  })
}

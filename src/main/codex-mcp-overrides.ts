// An MCP server handed to Codex as a `-c mcp_servers.<id>=<table>` override
// rides Codex's command line, which every user of the machine can read (`ps`).
// A server's `env` values and HTTP headers are where its secrets sit, so they
// travel in Codex's environment instead, which only the same user can read, and
// the table names the variables that hold them: `env_vars` for a stdio server
// (Codex hands the named variables from its own environment to the server) and
// `env_http_headers` for an HTTP one (header name to the variable holding its
// value). Both keys are Codex's own (codex-cli 0.161.0 config schema).
//
// An installed extension's server is the exception: its env values are public
// manifest data, not secrets, and the approval showed them as the server's
// environment. In Codex's own environment they would reach Codex and every
// command its agent runs (a `PYTHONPATH`, a `DEBUG`), so they stay inline in
// its table (`inlineEnv`).

import type { ConversationMcpServer } from '../shared/conversation-runtime'
import { STEERING_ENV } from '../shared/mcp/terminal-secrets'
import { STUDIO_MCP_SERVER_ID } from '../shared/product-identity'
import { MCP_SECRET_ENV_PREFIX, TOOL_TIMEOUT_MS_ENV } from '../shared/studio-env'

/** The fields of a server this file renders; both the chat and the terminal launch shapes have them. */
export type CodexMcpServerFields = Pick<
  ConversationMcpServer,
  'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'envVarNames' | 'toolTimeoutMs'
> & {
  id?: string
  /** The names of the values that the person saved as secrets. One is never written into the table. */
  savedEnvNames?: readonly string[]
  savedHeaderNames?: readonly string[]
}

/**
 * How long Codex holds a call to the app's own gateway open. It gives up after
 * 300 seconds by default, whatever progress it is sent, so nothing keeps a
 * longer wait alive; the longest wait of any tool is 600 seconds. The
 * gateway is told the same number, so a tool that waits answers inside it. A
 * chat whose server names its own limit (`toolTimeoutMs`) has that one instead.
 */
const CODEX_GATEWAY_TOOL_TIMEOUT_S = 660

/**
 * What one launch's servers put in the child's environment. `base` is the
 * environment the child starts from: a server variable it already sets to
 * something else stays in the table, since overriding it would change what
 * the CLI itself, and every server it starts, sees.
 */
export type CodexMcpEnv = {
  readonly base: Readonly<Record<string, string | undefined>>
  readonly env: Record<string, string>
}

export function codexMcpEnv(base: Readonly<Record<string, string | undefined>>): CodexMcpEnv {
  return { base, env: {} }
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u

/** A value the environment can carry: one line (a WSL child reads each from stdin) with no NUL. */
function carriable(value: string): boolean {
  return !/[\r\n\0]/u.test(value)
}

/**
 * Puts `value` in the environment under `key`, unless that would change the CLI
 * itself or a variable already set. One that cannot go there stays in its table.
 */
function carryServerEnv(carrier: CodexMcpEnv, key: string, value: string): boolean {
  if (!ENV_NAME.test(key) || STEERING_ENV.test(key) || !carriable(value)) return false
  const already = carrier.base[key]
  if (already !== undefined && already !== value) return false
  const taken = carrier.env[key]
  if (taken !== undefined && taken !== value) return false
  carrier.env[key] = value
  return true
}

/** Puts a header value in the environment under a fresh name of Studio's own; null when it cannot go there. */
function carryHeader(carrier: CodexMcpEnv, value: string): string | null {
  if (!carriable(value)) return null
  let index = 1
  while (`${MCP_SECRET_ENV_PREFIX}${index}` in carrier.env) index += 1
  const name = `${MCP_SECRET_ENV_PREFIX}${index}`
  carrier.env[name] = value
  return name
}

/** A TOML basic string. JSON's escapes are a subset TOML reads the same way. */
function tomlString(value: string): string {
  return JSON.stringify(value)
}

export function tomlInlineTable(entries: ReadonlyArray<readonly [string, string]>): string {
  return `{ ${entries.map(([key, value]) => `${tomlString(key)} = ${value}`).join(', ')} }`
}

function tomlList(values: readonly string[]): string {
  return `[${values.map(tomlString).join(', ')}]`
}

/**
 * The fields of one server's Codex table, each `[key, TOML value]`, with its
 * env values and header values moved into `carrier.env`. Anything that cannot
 * move (a multi-line value, a name the CLI itself reads, a name that another
 * server has with another value) is written inline as before, unless it is a
 * saved secret: that one is left out, and `leftOut` is told.
 */
export function codexMcpServerFields(
  server: CodexMcpServerFields,
  carrier: CodexMcpEnv,
  options: { inlineEnv?: boolean; leftOut?: () => void } = {},
): Array<[string, string]> {
  const fields: Array<[string, string]> = []
  const writeInline = (
    table: Array<[string, string]>,
    [name, value]: [string, string],
    secrets: readonly string[] = [],
  ) => {
    if (secrets.includes(name)) options.leftOut?.()
    else table.push([name, tomlString(value)])
  }
  const gateway = server.id === STUDIO_MCP_SERVER_ID
  const timeoutS = server.toolTimeoutMs
    ? Math.ceil(server.toolTimeoutMs / 1_000)
    : gateway && server.transport === 'stdio'
      ? CODEX_GATEWAY_TOOL_TIMEOUT_S
      : null
  if (server.transport === 'stdio') {
    fields.push(['command', tomlString(server.command ?? '')])
    if (server.args?.length) fields.push(['args', tomlList(server.args)])
    const names = [...(server.envVarNames ?? [])]
    const inline: Array<[string, string]> = []
    const env = {
      ...server.env,
      ...(gateway && timeoutS ? { [TOOL_TIMEOUT_MS_ENV]: String(timeoutS * 1000) } : {}),
    }
    for (const [key, value] of Object.entries(env)) {
      if (!options.inlineEnv && carryServerEnv(carrier, key, value)) {
        if (!names.includes(key)) names.push(key)
      } else writeInline(inline, [key, value], server.savedEnvNames)
    }
    if (names.length > 0) fields.push(['env_vars', tomlList(names)])
    if (inline.length > 0) fields.push(['env', tomlInlineTable(inline)])
    if (timeoutS) fields.push(['tool_timeout_sec', String(timeoutS)])
    return fields
  }
  fields.push(['url', tomlString(server.url ?? '')])
  if (server.envVarNames?.length) fields.push(['bearer_token_env_var', tomlString(server.envVarNames[0])])
  const inline: Array<[string, string]> = []
  const byName: Array<[string, string]> = []
  for (const [key, value] of Object.entries(server.headers ?? {})) {
    if (server.envVarNames?.length && key.toLowerCase() === 'authorization') continue
    const name = carryHeader(carrier, value)
    if (name) byName.push([key, tomlString(name)])
    else writeInline(inline, [key, value], server.savedHeaderNames)
  }
  if (inline.length > 0) fields.push(['http_headers', tomlInlineTable(inline)])
  if (byName.length > 0) fields.push(['env_http_headers', tomlInlineTable(byName)])
  if (timeoutS) fields.push(['tool_timeout_sec', String(timeoutS)])
  return fields
}

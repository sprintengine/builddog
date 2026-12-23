// Which terminals start an MCP server without the secret values that a person
// saved for it. The launch (server/mcp-servers/terminal-server-values.ts) and
// the form that says so (renderer McpServerForm) both read it from here.

import type { PluginRegistryListEntry } from '../../../packages/studio-protocol/src/public'
import type { PluginManifest } from '../plugin-manifest'

/** The CLIs whose terminals and chats get a server that is added by hand. */
export const NEW_SERVER_CLIENTS = ['codex', 'claude-code']

/** How a CLI's terminal takes a secret value of a server; undefined for a CLI that reads no servers. */
export function terminalMcpSecrets(
  manifest: Pick<PluginManifest, 'mcpConfig' | 'launchIntegration'> | undefined,
): PluginRegistryListEntry['terminalMcpSecrets'] {
  const format = manifest?.mcpConfig?.format
  if (!format) return undefined
  if (format === 'claude-code' || format === 'opencode') return 'reference'
  return manifest?.launchIntegration?.route === 'codex' ? 'named-variables' : 'none'
}

/**
 * Variables that steer how a process runs, or that BuildDog or Codex set
 * themselves. One of these never goes into the CLI's own environment, where it
 * would change the CLI and not just the server.
 */
export const STEERING_ENV =
  /^(?:PATH|HOME|USER|LOGNAME|SHELL|PWD|TERM|COLORTERM|FORCE_HYPERLINK|TMPDIR|TMP|TEMP|LANG|WSLENV|COMSPEC|PATHEXT|SYSTEMROOT|WINDIR|USERPROFILE|APPDATA|LOCALAPPDATA)$|^(?:LC_|NODE_|NPM_|LD_|DYLD_|ELECTRON_|BUILDDOG_|CODEX_|OPENAI_|RUST_|GIT_|SSL_|XDG_)|_PROXY$/iu

export type TerminalsWithoutSecrets = {
  /** CLIs, by name, none of whose terminals get the values. */
  always: string[]
  /** CLIs, by name, whose terminals miss them only when they start with connectors. */
  withConnectors: string[]
}

export function terminalsWithoutSecrets(
  clis: readonly Pick<PluginRegistryListEntry, 'id' | 'displayName' | 'terminalMcpSecrets'>[],
  /** The CLIs that the server is for. */
  clients: readonly string[],
  /** The names of the variables that hold a secret. */
  variables: readonly string[],
): TerminalsWithoutSecrets {
  const steers = variables.some((name) => STEERING_ENV.test(name))
  const found: TerminalsWithoutSecrets = { always: [], withConnectors: [] }
  for (const { id, displayName, terminalMcpSecrets: way } of clis) {
    if (!clients.includes(id)) continue
    if (way === 'none' || (way === 'named-variables' && steers)) found.always.push(displayName)
    else if (way === 'named-variables') found.withConnectors.push(displayName)
  }
  return found
}

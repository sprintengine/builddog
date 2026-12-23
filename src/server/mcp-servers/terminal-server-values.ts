// How a terminal agent's MCP servers get their saved values.
//
// A chat hands a server to its agent over the agent's own input. A terminal's
// CLI reads its servers from a file or from its command line, so the value goes
// into the terminal's environment, and what the CLI reads names the variable:
//
// - a file in Claude Code's format, and OpenCode's settings: by a reference that
//   the CLI fills in itself;
// - Codex's command line: the overrides name each variable
//   (main/codex-mcp-overrides.ts), and what cannot go that way is left out.
//
// Where neither works (a CLI that reads its servers from a settings file in
// Codex's format, and any terminal in WSL, whose environment is written into a
// script there), the value is left out, because it would lie in a plain file.

import type { McpServerConfig, McpSettings } from '../../shared/electron-api'
import type { PluginManifest } from '../../shared/plugin-manifest'
import { terminalMcpSecrets } from '../../shared/mcp/terminal-secrets'
import { MCP_SECRET_ENV_PREFIX } from '../../shared/studio-env'
import { codexMcpEnv, codexMcpServerFields } from '../../main/codex-mcp-overrides'
import { hasSavedValues, withValues, type McpServerValueStore } from './mcp-server-values'

export type TerminalServerValues = {
  settings: McpSettings
  /** For the terminal's environment. */
  env: Record<string, string>
  /** Servers that start without a value that the person saved for them. */
  incomplete: string[]
}

type Launch = {
  /** The CLI, as a server's `clients` name it. */
  client: string
  manifest: Pick<PluginManifest, 'mcpConfig' | 'launchIntegration'> | undefined
  wsl: boolean
  /** A launch that writes its one server into its worktree's own settings. */
  connector: boolean
}

export async function terminalServerValues(
  settings: McpSettings,
  store: McpServerValueStore,
  launch: Launch,
): Promise<TerminalServerValues> {
  const env: Record<string, string> = {}
  const incomplete: string[] = []
  // Another server's values have no business in this terminal's environment.
  const starts = (server: McpServerConfig) =>
    settings.syncEnabled && server.enabled && server.clients.includes(launch.client) && hasSavedValues(server)
  if (!Object.values(settings.servers).some(starts)) return { settings, env, incomplete }
  await store.open()
  const way = launch.wsl ? 'none' : terminalMcpSecrets(launch.manifest)
  const reference =
    way !== 'reference'
      ? null
      : launch.manifest?.mcpConfig?.format === 'opencode'
        ? (name: string) => `{env:${name}}`
        : (name: string) => `\${${name}}`
  const onCodexCommandLine = way === 'named-variables' && !launch.connector

  const byReference = (values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => {
        const variable = `${MCP_SECRET_ENV_PREFIX}${Object.keys(env).length + 1}`
        env[variable] = value
        return [name, reference!(variable)]
      }),
    )

  const ready = (server: McpServerConfig): McpServerConfig => {
    if (!starts(server)) return server
    const values = store.get(server.id)
    if (values && reference)
      return withValues(server, { env: byReference(values.env), headers: byReference(values.headers) })
    if (values && onCodexCommandLine) {
      const filled = withValues(server, values)
      // Only the tables of values that stay on the command line have these names.
      const inline = codexMcpServerFields(filled, codexMcpEnv(process.env)).some(
        ([field]) => field === 'env' || field === 'http_headers',
      )
      if (!inline) return filled
    }
    incomplete.push(server.name)
    return server
  }
  const servers = Object.fromEntries(Object.entries(settings.servers).map(([id, server]) => [id, ready(server)]))
  return { settings: { ...settings, servers }, env, incomplete }
}

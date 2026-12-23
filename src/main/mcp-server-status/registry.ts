import { resolve } from 'node:path'

import { readMcpTools } from '../../../packages/conversation-timeline/src/chatMcp'
import type { AgentMcpServerStatus, AgentMcpTool } from '../../shared/skills'

// What each chat CLI last said about its MCP servers, per folder: a Claude
// session's init names every server it loaded with its connection state, and
// Codex reports each server's startup. The config files say which servers are
// set up; only a running CLI can say whether one connected, failed, or is
// waiting for a sign-in, so the picker reads this beside them. Kept per folder
// because a project's servers differ from the next one's.
//
// A connected server's tools ride along, for the MCP pill's card: each tool's
// name, description and whether it only reads or may destroy something. They
// are the server's own words, so they are cut to one line of a known length
// here, once, before anything shows or sends them (`readMcpTools`).

export type McpServerReport = {
  id: string
  /** Absent for an agent that does not say how its servers connected (an ACP one). */
  status?: AgentMcpServerStatus
  error?: string
  toolCount?: number
  /** The tools a connected server brought, where the CLI lists them. */
  tools?: AgentMcpTool[]
  /** The plugin that brought it, where the CLI names one. */
  plugin?: string
}

const reports = new Map<string, Map<string, McpServerReport>>()

const keyOf = (cli: string, cwd: string) => `${cli}\u0000${resolve(cwd)}`

/**
 * `replace` is a whole list (an init names every server), so a server missing
 * from it is gone; without it the reports update one server each. A server
 * that is still connected in a report that names no tools keeps the tools it
 * was last given; one that is no longer connected has none.
 */
export function publishMcpServerStatus(input: {
  cli: string
  cwd: string
  servers: readonly McpServerReport[]
  replace?: boolean
}): void {
  const key = keyOf(input.cli, input.cwd)
  const before = reports.get(key)
  const next = input.replace ? new Map<string, McpServerReport>() : new Map(before)
  for (const server of input.servers) {
    const tools = readMcpTools(server.tools)
    const plugin = server.plugin?.trim().slice(0, 200) || before?.get(server.id)?.plugin
    // A report that names no tools (a Claude init, which every exchange
    // opens with) leaves a still-connected server the tools it had, so the
    // card does not empty until the status answer that lists them comes back.
    const kept = server.status !== 'connected' || tools ? undefined : before?.get(server.id)
    const { tools: _tools, plugin: _plugin, ...report } = server
    next.set(server.id, {
      ...report,
      ...(kept?.toolCount !== undefined && report.toolCount === undefined ? { toolCount: kept.toolCount } : {}),
      ...(tools ? { tools } : kept?.tools ? { tools: kept.tools } : {}),
      ...(plugin ? { plugin } : {}),
    })
  }
  reports.set(key, next)
}

export function mcpServerStatusFor(cli: string, cwd: string): ReadonlyMap<string, McpServerReport> {
  return reports.get(keyOf(cli, cwd)) ?? new Map()
}

/** For tests. */
export function clearMcpServerStatus(): void {
  reports.clear()
}

const STATUSES: ReadonlySet<string> = new Set<AgentMcpServerStatus>([
  'connected',
  'failed',
  'needs-auth',
  'pending',
  'disabled',
])

export function isMcpServerStatus(value: unknown): value is AgentMcpServerStatus {
  return typeof value === 'string' && STATUSES.has(value)
}

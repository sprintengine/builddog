// MCP tool contract for the Studio gateway. Node-free on purpose:
// these shapes are shared by the socket server (src/main/automation), the
// module host's contribution point (MainHost.registerMcpTools), and the SDK
// mirror in packages/extension-sdk — src/shared cannot import src/main (TS6307).

import { STUDIO_RESERVED_TOOLSET_NAMES } from '../../../packages/studio-protocol/src/public'
import { isRecord } from '../records'

/** Re-exported: this module was the entry point importers already had. */
export { isRecord }

export type McpToolResult = {
  // Text, or an image part (a browser snapshot, base64 PNG/JPEG) the client
  // renders inline — the MCP `image` content shape.
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

export type McpToolRegistration = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /**
   * Declares that the tool CHANGES state. The Studio gateway reads it for two
   * decisions: a remote (tailnet) caller must hold `<family>:operate` rather
   * than the read-only `<family>:read` to invoke it, and every call — including
   * one refused for want of that scope — is written to the gateway audit with
   * the calling device. Only an explicit `false` makes a module's tool a read:
   * advertised to every paired device on the read scope and not audited. A
   * module's tool that omits it is treated as mutating. Core tools are
   * classified by the gateway's own table.
   */
  mutates?: boolean
  handler: (args: Record<string, unknown>, context?: McpConnectionContext) => Promise<McpToolResult>
}

export type McpConnectionMetadata = {
  /**
   * `studio-agent`/`external-local` reach the gateway over the owner-only local
   * socket. A declared identity is advisory — anything with filesystem access
   * could claim it — unless the connection presented the launch token Studio
   * issued that agent's launch, in which case the identity is the token's.
   * `remote-tailnet` is the opt-in tailnet listener, where the transport
   * PROVED which paired device is calling before dispatch.
   */
  kind: 'studio-agent' | 'external-local' | 'remote-tailnet'
  workspaceId?: string
  agentId?: string
  agentName?: string
  cliId?: string
  /**
   * How long the agent's CLI holds a tool call open before it gives up, when
   * BuildDog set that limit in the entry that it handed the CLI. A tool that
   * waits answers inside it.
   */
  toolTimeoutMs?: number
  /** Paired tailnet device id; set by the transport, never by the client. */
  deviceId?: string
  /** Human name that device was paired under. */
  deviceName?: string
  /** Tailscale node name of the calling peer; absent when whois could not resolve it. */
  peerNode?: string
  /**
   * The paired device is the owner's own (`machine:operate`): set by the
   * tailnet transport from the pairing as it stands at each request, never by
   * the client. Such a device is held to what an owner on this machine is.
   */
  ownersDevice?: boolean
  /**
   * Whether the identity above was PROVEN rather than declared: true when the
   * connection presented the launch token Studio issued that agent's launch,
   * or when the tailnet transport established the paired device. A module
   * tool's handler always receives it set (the gateway fills in `false`); it
   * is optional here because core transports write metadata before that.
   */
  verified?: boolean
}

export type McpConnectionContext = {
  metadata: McpConnectionMetadata
}

/**
 * Whether the caller is a paired device that is not the owner's own: the
 * caller that a tool holds to this machine's projects, or refuses outright
 * for work on this machine's disk. The owner's own device is held to what the
 * owner is.
 */
export function isGuestDevice(context: McpConnectionContext | undefined): boolean {
  return context?.metadata?.kind === 'remote-tailnet' && context.metadata.ownersDevice !== true
}

// ── Tool names ───────────────────────────────────────────────────────────────

/**
 * The name an MCP client files a tool under. Several clients take no dot in a
 * tool name and write `schedule_list` for `schedule.list`, so a module's
 * `schedule_list` and the core's `schedule.list` are one name to the agent.
 * Collisions are judged on this form, never on the raw strings.
 */
export function mcpToolWireName(name: string): string {
  return name.trim().toLowerCase().replace(/\./gu, '_')
}

/**
 * The core gateway tool a module tool name would collide with, or null. A
 * collision is the same wire name as a core tool, or a name in one of the
 * families that Studio keeps for its own tools (`browser_*`, `schedule.*`, …).
 */
export function coreMcpToolConflict(name: string, coreToolNames: Iterable<string>): string | null {
  const wire = mcpToolWireName(name)
  for (const core of coreToolNames) {
    if (mcpToolWireName(core) === wire) return core
  }
  // Every family that Studio keeps for its own tools is reserved, whether or
  // not this server serves it now. The shell's toolsets (the browser, the
  // editor, diff tours, terminals) may not be offered yet, and a
  // module tool in one would shadow a shell tool once the window connects.
  // The desktop offers a WSL server its scheduled agents and the
  // marketplace index, and a server that served one tool of such a family
  // itself would refuse the desktop's whole family.
  const family = wire.split('_')[0]
  return family && STUDIO_RESERVED_TOOLSET_NAMES.includes(family) ? `${family}.*` : null
}

// Result shaping every gateway tool needs, core-owned and module-owned alike.
// They live beside the contract rather than in core's gateway file so a module
// tree can answer in the gateway's own vocabulary without importing core's
// gateway. Types above are drift-guarded against the SDK mirror;
// these helpers are not part of that mirror.

export function toolSuccess(structured: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  }
}

export function toolError(code: string, message: string): McpToolResult {
  return {
    content: [{ type: 'text', text: `${code}: ${message}` }],
    structuredContent: { ok: false, error: { code, message } },
    isError: true,
  }
}

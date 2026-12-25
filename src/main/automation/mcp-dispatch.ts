import { copy } from '../../shared/copy'
import { isRecord } from '../../shared/records'

/** Re-exported: this module was the entry point importers already had. */
export { isRecord }
import {
  isSupportedMcpProtocolVersion,
  negotiateMcpProtocolVersion,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from '../../shared/mcp/protocol'
import {
  toolError,
  type McpConnectionContext,
  type McpConnectionMetadata,
  type McpToolRegistration,
  type McpToolResult,
} from '../../shared/modules/mcp-tools'
import {
  bindGatewayConversation,
  gatewayCallView,
  gatewayConversation,
  gatewayLaunchEnded,
  runGatewayCall,
  type GatewayCallScope,
} from '../../server/tools/client-tool-gateway'
import {
  gatewayLaunchTokenDigest,
  resolveGatewayLaunchToken,
  type GatewayLaunchIdentity,
} from '../../server/core/gateway-launch-tokens'
import { hasShortToolList, listedTools, searchTools, TOOL_SEARCH, giveShortToolList } from './short-tool-list'
import type { ClientToolInstanceInfo } from '../../server/tools/client-tool-registry'

// The gateway's MCP method semantics, independent of how bytes arrive.
//
// Two transports carry the same surface: the owner-only local socket
// (mcp-socket-server.ts) and the opt-in tailnet HTTP/WS listener
// (tailnet/tailnet-gateway-server.ts). Everything they must agree on —
// protocol-version negotiation and validation, the tools/list TTL, how a
// tools/call failure is reported, when the audit hook fires — lives here, so a
// change to the contract cannot land on one transport and miss the other.
//
// What stays in the transports: framing, connection lifetime, and
// authentication. The local socket's authentication is filesystem permissions;
// the tailnet listener's is a device token, and it passes its scope decision in
// through `McpDispatchGate`.

export const JSONRPC_PARSE_ERROR = -32700
export const JSONRPC_INVALID_REQUEST = -32600
const JSONRPC_METHOD_NOT_FOUND = -32601
export const JSONRPC_INVALID_PARAMS = -32602
export const JSONRPC_INTERNAL_ERROR = -32603

// How long a client may reuse a tools/list answer (2026-07-28's `ttlMs`, SEP-2549).
// Five minutes rather than a session, because module enable/disable rewrites this
// surface live; a client on a persistent transport also gets
// notifications/tools/list_changed the moment it does, so the TTL is the floor for
// a client that ignores notifications, not the mechanism. `cacheScope` is
// deliberately absent: the gateway serves one client scope, so there is
// nothing for a client to key a cache by.
const TOOLS_LIST_TTL_MS = 300_000

type McpDispatchOutcome =
  | { kind: 'result'; value: Record<string, unknown> }
  | { kind: 'error'; code: number; errorMessage: string }
  | { kind: 'no_response' }

/**
 * A transport's authorization hooks. Absent (the local socket) means the
 * connection may see and call everything the gateway serves.
 */
export type McpDispatchGate = {
  /** Narrow what `tools/list` reports for this caller. */
  filterTools?: (tools: McpToolRegistration[]) => McpToolRegistration[]
  /**
   * Refuse a `tools/call` before the handler runs. Return the refusal as a tool
   * result (never a thrown error), or null to allow. A refusal still reaches
   * `onToolCall`, so a blocked mutation attempt is audited like any other.
   */
  authorizeToolCall?: (toolName: string) => McpToolResult | null
}

/** What a transport gives one message beyond its params: its JSON-RPC id, and a way to send the caller a notification. */
export type McpDispatchIo = {
  requestId?: JsonRpcId
  notify?: (message: Record<string, unknown>) => void
  /** When the message arrived, for a transport that may keep it waiting behind another. */
  receivedAt?: number
  /** Told once a tool call only waits, so a transport that runs calls in order may start the next. */
  onWaiting?: () => void
  /** The caller's connection, while it lasts: when it ends, the call is cancelled as a cancel would. */
  signal?: AbortSignal
  /**
   * The metadata this one dispatch runs under, when the transport sets it
   * per request: a tool call keeps it for as long as it runs, whatever the
   * connection's metadata becomes meanwhile (`gatewayCallView`).
   */
  metadata?: McpConnectionMetadata
}

export type McpDispatcher = {
  dispatch(
    method: string,
    params: Record<string, unknown>,
    context: McpConnectionContext,
    gate?: McpDispatchGate,
    io?: McpDispatchIo,
  ): Promise<McpDispatchOutcome>
}

/** One gateway tool call, as the audit hook hears it. */
export type McpToolCallEvent = {
  context: McpConnectionContext
  tool: string
  args: Record<string, unknown>
  durationMs: number
  result?: McpToolResult
  error?: unknown
  /** The client that ran it, for a tool a client offers. */
  servedBy?: ClientToolInstanceInfo
}

/** What the gateway's client tools add to the dispatcher. */
export type McpClientToolHooks = {
  /** Settles once a server that expects its shell's toolsets has them, or has waited long enough. */
  ready(): Promise<void>
  /** A call to a client tool this connection was never listed: answered rather than refused as unknown. */
  fallback(context: McpConnectionContext, name: string): McpToolRegistration | null
}

// The tools/call requests running on each connection, by their JSON-RPC id,
// so an agent's `notifications/cancelled` can stop one.
const runningCalls = new WeakMap<McpConnectionContext, Map<string, AbortController>>()
// Cancellations that arrived before their call started: a cancellation is
// handled as it arrives, while the call it names may still be queued behind
// another request on the same connection. Bounded; the oldest go first.
const earlyCancels = new WeakMap<McpConnectionContext, Set<string>>()
const MAX_EARLY_CANCELS = 64
const LAUNCH_ENDED_MESSAGE = copy.main.automation.mcpDispatch.theLaunchThisConnectionBelonged
/**
 * How often a call that runs on says so to a caller that asked for its
 * progress. OpenCode gives a call up after 60 seconds of silence and starts
 * that count again at each progress message (measured with OpenCode 1.18.32,
 * which held a call open for 330 seconds this way).
 */
const CALL_PROGRESS_INTERVAL_MS = 15_000
/**
 * How long a caller that asks for progress is trusted to hold a call open,
 * when its limit was not declared. Asking does not mean that progress keeps
 * the call alive: Codex 0.179.0 asks for it too, and still gives up at its own
 * limit, 300 seconds by default.
 */
const PROGRESS_CALLER_HOLDS_MS = 300_000
const callKey = (id: JsonRpcId) => (typeof id === 'number' ? `n:${id}` : `s:${String(id)}`)

export function createMcpDispatcher(options: {
  serverName: string
  serverVersion: string
  /** The tools this connection may see, resolved per request: client tools differ by connection. */
  resolveTools: (context?: McpConnectionContext) => McpToolRegistration[]
  clientTools?: McpClientToolHooks
  onToolCall?: (event: McpToolCallEvent) => void
}): McpDispatcher {
  // What this caller may see: the only tools that are listed to it or found by a search.
  const visibleTools = (context: McpConnectionContext, gate: McpDispatchGate | undefined) => {
    const resolved = options.resolveTools(context)
    return gate?.filterTools ? gate.filterTools(resolved) : resolved
  }
  return {
    async dispatch(method, params, context, gate, io): Promise<McpDispatchOutcome> {
      // A connection a launch token proved ends with the launch: its transport
      // closes it, and anything it still asks meanwhile is refused.
      if (gatewayLaunchEnded(context) && method !== 'notifications/cancelled')
        return { kind: 'error', code: JSONRPC_INVALID_REQUEST, errorMessage: LAUNCH_ENDED_MESSAGE }
      switch (method) {
        case 'builddog/connect': {
          const declared = applyDeclaredConnectionMetadata(context.metadata, params)
          if (!declared.ok) return { kind: 'error', code: JSONRPC_INVALID_REQUEST, errorMessage: declared.message }
          const proven = provenLaunch(context, params)
          if (!proven.ok) return { kind: 'error', code: JSONRPC_INVALID_REQUEST, errorMessage: proven.message }
          context.metadata = proven.identity
            ? {
                ...declared.metadata,
                kind: 'studio-agent',
                workspaceId: proven.identity.workspaceId,
                agentId: proven.identity.agentId,
                ...(proven.identity.agentName ? { agentName: proven.identity.agentName } : {}),
                ...(proven.identity.cliId ? { cliId: proven.identity.cliId } : {}),
                // The launch token is the proof: this agent is who it says.
                verified: true,
              }
            : declared.metadata
          if (params.shortToolList === true) giveShortToolList(context)
          if (proven.identity) bindGatewayConversation(context, proven.identity, proven.launchDigest)
          return { kind: 'no_response' }
        }
        case 'initialize': {
          // Negotiate, never echo: a client asking for a version we do not
          // implement is answered with the newest one we do (shared/mcp/protocol).
          // Optional since 2026-07-28 removed the handshake, and it always was here:
          // this switch gates nothing on it, so tools/list and tools/call answer a
          // connection that never sent one. Nothing to un-gate; there is no gate.
          return {
            kind: 'result',
            value: {
              protocolVersion: negotiateMcpProtocolVersion(params.protocolVersion),
              capabilities: { tools: { listChanged: true } },
              serverInfo: { name: options.serverName, version: options.serverVersion },
            },
          }
        }
        case 'notifications/initialized':
          return { kind: 'no_response' }
        case 'notifications/cancelled': {
          // The agent gave up on a call: one a client is running is cancelled
          // there too. A call that already answered, or an id never seen, is nothing.
          const requestId = params.requestId
          if (typeof requestId === 'string' || typeof requestId === 'number') {
            const running = runningCalls.get(context)?.get(callKey(requestId))
            if (running) running.abort()
            else {
              const early = earlyCancels.get(context) ?? new Set<string>()
              earlyCancels.set(context, early)
              early.add(callKey(requestId))
              if (early.size > MAX_EARLY_CANCELS) early.delete(early.values().next().value!)
            }
          }
          return { kind: 'no_response' }
        }
        case 'ping':
          return { kind: 'result', value: {} }
        case 'tools/list': {
          await options.clientTools?.ready()
          const tools = listedTools(context, visibleTools(context, gate))
          return {
            kind: 'result',
            value: {
              tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
              ttlMs: TOOLS_LIST_TTL_MS,
            },
          }
        }
        case 'tools/call': {
          const name = typeof params.name === 'string' ? params.name : ''
          await options.clientTools?.ready()
          if (name === TOOL_SEARCH && hasShortToolList(context)) {
            // It waits for the agent's next `tools/list`, which must not queue behind it.
            io?.onWaiting?.()
            const query = isRecord(params.arguments) ? params.arguments.query : undefined
            const result = await searchTools(
              context,
              visibleTools(context, gate),
              typeof query === 'string' ? query : '',
              () => io?.notify?.({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }),
            )
            return { kind: 'result', value: result as unknown as Record<string, unknown> }
          }
          const tool =
            options.resolveTools(context).find((candidate) => candidate.name === name) ??
            options.clientTools?.fallback(context, name) ??
            null
          if (!tool) {
            return {
              kind: 'error',
              code: JSONRPC_INVALID_PARAMS,
              errorMessage: copy.main.automation.mcpDispatch.unknownTool(name),
            }
          }
          const args = isRecord(params.arguments) ? params.arguments : {}
          const refusal = gate?.authorizeToolCall?.(name)
          // The call's own view of the connection, fixed for as long as it runs.
          const callContext = io?.metadata ? gatewayCallView(context, io.metadata) : context
          if (refusal) {
            options.onToolCall?.({ context: callContext, tool: name, args, durationMs: 0, result: refusal })
            return { kind: 'result', value: refusal as unknown as Record<string, unknown> }
          }
          // Tool-domain failures (unknown workspace, malformed payload) come back
          // as MCP tool results with isError: true — explicit, never fake success.
          const undeclared = undeclaredArguments(tool.inputSchema, args)
          if (undeclared.length > 0) {
            const result = undeclaredArgumentsResult(name, tool.inputSchema, undeclared)
            options.onToolCall?.({ context: callContext, tool: name, args, durationMs: 0, result })
            return { kind: 'result', value: result as unknown as Record<string, unknown> }
          }
          const startedAt = Date.now()
          // A call the agent may cancel, and whose progress it asked to hear.
          const controller = new AbortController()
          const key = io?.requestId === undefined || io.requestId === null ? null : callKey(io.requestId)
          const running = runningCalls.get(context) ?? new Map<string, AbortController>()
          runningCalls.set(context, running)
          if (key) running.set(key, controller)
          // Cancelled while it waited its turn: it starts cancelled.
          if (key && earlyCancels.get(context)?.delete(key)) controller.abort()
          // Its connection's lifetime bounds it: a caller that has gone is waited on by no one.
          const connectionEnded = () => controller.abort()
          if (io?.signal?.aborted) controller.abort()
          else io?.signal?.addEventListener('abort', connectionEnded, { once: true })
          const meta = isRecord(params._meta) ? params._meta : undefined
          const progressToken =
            typeof meta?.progressToken === 'string' || typeof meta?.progressToken === 'number'
              ? meta.progressToken
              : undefined
          let steps = 0
          const notify = io?.notify
          const progress: GatewayCallScope['progress'] =
            progressToken !== undefined && notify
              ? (update) => {
                  // MCP progress must rise; a client that names no number still moves it.
                  steps = Math.max(steps + 1, typeof update.progress === 'number' ? update.progress : 0)
                  notify({
                    jsonrpc: '2.0',
                    method: 'notifications/progress',
                    params: {
                      progressToken,
                      progress: steps,
                      ...(typeof update.total === 'number' ? { total: update.total } : {}),
                      ...(update.message ? { message: update.message } : {}),
                    },
                  })
                }
              : undefined
          const heldForMs = callContext.metadata.toolTimeoutMs ?? (progress ? PROGRESS_CALLER_HOLDS_MS : undefined)
          const scope: GatewayCallScope = {
            signal: controller.signal,
            receivedAt: io?.receivedAt ?? startedAt,
            ...(heldForMs === undefined ? {} : { heldForMs }),
            ...(io?.onWaiting ? { onWaiting: io.onWaiting } : {}),
            ...(progress ? { progress } : {}),
          }
          let keepOpen: ReturnType<typeof setTimeout> | undefined
          const sayStillRunning = (tell: NonNullable<typeof progress>) => {
            keepOpen = setTimeout(() => {
              tell({})
              sayStillRunning(tell)
            }, CALL_PROGRESS_INTERVAL_MS)
            keepOpen.unref?.()
          }
          if (progress) sayStillRunning(progress)
          try {
            // Given up on before it started: running it now would do work, such
            // as starting a sub-agent, that its agent never hears of.
            if (controller.signal.aborted) {
              const result = toolError('cancelled', copy.main.automation.mcpDispatch.cancelledBeforeItStarted(name))
              options.onToolCall?.({ context: callContext, tool: name, args, durationMs: 0, result })
              return { kind: 'result', value: result as unknown as Record<string, unknown> }
            }
            const result = await runGatewayCall(scope, () => tool.handler(args, callContext))
            options.onToolCall?.({
              context: callContext,
              tool: name,
              args,
              durationMs: Date.now() - startedAt,
              result,
              ...(scope.servedBy ? { servedBy: scope.servedBy } : {}),
            })
            return { kind: 'result', value: result as unknown as Record<string, unknown> }
          } catch (error) {
            options.onToolCall?.({
              context: callContext,
              tool: name,
              args,
              durationMs: Date.now() - startedAt,
              error,
            })
            throw error
          } finally {
            clearTimeout(keepOpen)
            io?.signal?.removeEventListener('abort', connectionEnded)
            if (key && running.get(key) === controller) running.delete(key)
          }
        }
        default:
          return {
            kind: 'error',
            code: JSONRPC_METHOD_NOT_FOUND,
            errorMessage: copy.main.automation.mcpDispatch.methodIsNotSupported(method),
          }
      }
    },
  }
}

/**
 * The arguments a call passed that its tool does not take, when the tool's
 * schema says it takes no others (`additionalProperties: false`, which nearly
 * every tool here declares). Nothing enforced that: a handler reads the keys
 * it knows, so a misspelled one (`projectroot`, `tabID`) was dropped without a
 * word and the call went ahead on its default — the project the agent was
 * launched from, the active tab — and answered as if it had done
 * what was asked. Only the top level is checked; a tool that leaves its schema
 * open is not.
 */
export function undeclaredArguments(schema: Record<string, unknown>, args: Record<string, unknown>): string[] {
  if (schema.additionalProperties !== false) return []
  const declared = isRecord(schema.properties) ? schema.properties : {}
  return Object.keys(args).filter((key) => !Object.hasOwn(declared, key))
}

/** The refusal of a call with arguments its tool does not take: what it named, and what the tool takes. */
function undeclaredArgumentsResult(name: string, schema: Record<string, unknown>, undeclared: string[]): McpToolResult {
  const declared = isRecord(schema.properties) ? Object.keys(schema.properties) : []
  const quote = (keys: string[]) => keys.map((key) => `"${key}"`).join(', ')
  return {
    content: [
      {
        type: 'text',
        text: copy.main.automation.mcpDispatch.wasNotRunItDoesNotTake(
          name,
          undeclared.length,
          quote(undeclared),
          quote(declared),
        ),
      },
    ],
    isError: true,
  }
}

/**
 * Apply the advisory identity a client declares over `builddog/connect`.
 *
 * The advisory fields are REPLACED wholesale, not merged: a re-declaration that
 * omits a field means the client is no longer claiming it, and carrying the old
 * value forward would attribute work to an agent that stopped saying it was
 * there. (This is the local socket's long-standing behaviour.)
 *
 * Transport-ESTABLISHED identity is untouchable. The tailnet listener proved
 * which paired device is calling before dispatch, so `kind: 'remote-tailnet'`
 * and its device fields survive whatever the client declares — otherwise a
 * remote caller could dress itself up as a trusted local Studio agent in the
 * audit log by sending one notification.
 *
 * And a declared agent stays that agent. An agent's launches are capped at its
 * own permission preset (launch-permission-cap.ts), so a connection that could
 * re-declare itself as another agent, or as no agent at all, could shed the
 * cap with one more frame. The bridge declares once per connection and a
 * reconnect is a new connection, so nothing legitimate changes the agent or
 * workspace mid-connection; the name and CLI may still be re-stated. This
 * guards the frames an agent can reach through its own tools; a caller with a
 * shell can open a fresh socket and declare anything, which is why the cap
 * rests on an agent on `none` having to ask before it runs one.
 */
function applyDeclaredConnectionMetadata(
  established: McpConnectionMetadata,
  params: Record<string, unknown>,
): { ok: true; metadata: McpConnectionMetadata } | { ok: false; message: string } {
  const text = (key: string): string | undefined => {
    const value = params[key]
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 256) : undefined
  }
  const agentId = text('agentId')
  const toolTimeoutMs = params.toolTimeoutMs
  const declared: McpConnectionMetadata = {
    kind: agentId ? 'studio-agent' : 'external-local',
    workspaceId: text('workspaceId'),
    agentId,
    agentName: text('agentName'),
    cliId: text('cliId'),
    ...(typeof toolTimeoutMs === 'number' && Number.isFinite(toolTimeoutMs) && toolTimeoutMs > 0
      ? { toolTimeoutMs }
      : {}),
  }
  if (
    established.kind === 'studio-agent' &&
    (declared.agentId !== established.agentId || declared.workspaceId !== established.workspaceId)
  ) {
    return {
      ok: false,
      message: copy.main.automation.mcpDispatch.thisConnectionIsAgentAndCannot(established.agentId),
    }
  }
  if (established.kind !== 'remote-tailnet') return { ok: true, metadata: declared }
  return {
    ok: true,
    metadata: {
      ...declared,
      kind: 'remote-tailnet',
      deviceId: established.deviceId,
      deviceName: established.deviceName,
      peerNode: established.peerNode,
      ...(established.ownersDevice === undefined ? {} : { ownersDevice: established.ownersDevice }),
      // What the transport proved stays proven; a declaration cannot add proof.
      ...(established.verified === undefined ? {} : { verified: established.verified }),
    },
  }
}

/**
 * The launch a connection's token proves, if it presented one a live launch
 * holds. The conversation is taken from the token and never from what the
 * connection declared, and once proven it does not change: a second token for
 * another conversation is refused. A paired device's connection is the
 * transport's to identify, and never takes a launch's identity.
 */
function provenLaunch(
  context: McpConnectionContext,
  params: Record<string, unknown>,
): { ok: true; identity: GatewayLaunchIdentity | null; launchDigest?: string } | { ok: false; message: string } {
  const token = typeof params.launchToken === 'string' ? params.launchToken.trim() : ''
  const bound = gatewayConversation(context)
  if (!token || context.metadata.kind === 'remote-tailnet') {
    // Re-stating an identity without the token keeps the conversation it proved.
    if (bound)
      return {
        ok: true,
        identity: {
          workspaceId: bound.workspaceId,
          agentId: bound.agentId,
          ...(context.metadata.agentName ? { agentName: context.metadata.agentName } : {}),
          ...(context.metadata.cliId ? { cliId: context.metadata.cliId } : {}),
        },
      }
    return { ok: true, identity: null }
  }
  const identity = resolveGatewayLaunchToken(token)
  // A token no live launch holds proves nothing; the declared identity stands
  // as the claim it always was.
  if (!identity) return { ok: true, identity: bound ? { ...bound } : null }
  if (bound && (bound.workspaceId !== identity.workspaceId || bound.agentId !== identity.agentId))
    return {
      ok: false,
      message: copy.main.automation.mcpDispatch.thisConnectionAlreadyBelongsTo,
    }
  return { ok: true, identity, launchDigest: gatewayLaunchTokenDigest(token) }
}

export type DeclaredProtocolVersion = { kind: 'absent' | 'supported' } | { kind: 'unsupported'; value: unknown }

/**
 * Read a per-request version declaration.
 *
 * 2026-07-28 lets a client declare its protocol version per request instead of
 * once in a handshake. `header` is the spec channel where a transport has one
 * (HTTP's `MCP-Protocol-Version`); `params._meta.protocolVersion` is the whole
 * of that channel on a header-less transport, and the fallback on both.
 *
 * Absent means the client made no claim and gets the default behaviour.
 * Anything present that is not one of our supported strings — a stale date, a
 * number, `null` — is a claim we cannot honour, and is reported as one rather
 * than quietly read as absent. A declaration is a commitment, not a proposal:
 * `initialize` downgrades an unsupported ask (the client still gets to decide),
 * but a frame that says "I am 2099-01-01" has already decided, so the honest
 * answer is an error rather than serving it under semantics it did not ask for.
 */
export function declaredProtocolVersion(
  params: Record<string, unknown>,
  header?: string | null,
): DeclaredProtocolVersion {
  if (typeof header === 'string' && header.trim()) {
    return isSupportedMcpProtocolVersion(header.trim())
      ? { kind: 'supported' }
      : { kind: 'unsupported', value: header.trim() }
  }
  const meta = isRecord(params._meta) ? params._meta : undefined
  if (!meta || !('protocolVersion' in meta) || meta.protocolVersion === undefined) return { kind: 'absent' }
  const value = meta.protocolVersion
  return isSupportedMcpProtocolVersion(value) ? { kind: 'supported' } : { kind: 'unsupported', value }
}

export function unsupportedProtocolVersionMessage(value: unknown): string {
  return copy.main.automation.mcpDispatch.unsupportedMCPProtocolVersionThis(
    quoteDeclared(value),
    SUPPORTED_MCP_PROTOCOL_VERSIONS.join(', '),
  )
}

/**
 * Render a rejected declaration for the error message.
 *
 * Bounded on purpose: the value is caller-controlled and a frame may be a
 * megabyte, so quoting it whole would let a client choose the size of our own
 * error response.
 */
function quoteDeclared(value: unknown): string {
  const rendered = JSON.stringify(value) ?? String(value)
  return rendered.length > 64 ? `${rendered.slice(0, 64)}…` : rendered
}

export type JsonRpcId = string | number | null

export function jsonRpcErrorResponse(id: JsonRpcId, code: number, errorMessage: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message: errorMessage } }
}

export function jsonRpcIdOf(value: unknown): JsonRpcId {
  if (!isRecord(value)) return null
  return typeof value.id === 'string' || typeof value.id === 'number' ? value.id : null
}

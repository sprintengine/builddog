import { randomBytes } from 'node:crypto'

import {
  STUDIO_MAX_TOOL_RESULT_BYTES,
  STUDIO_RESERVED_TOOLSET_NAMES,
  STUDIO_TOOL_LIMITS,
  isStudioBuiltInToolset,
  studioToolWireName,
  studioUtf8Length,
  type StudioCallFrame,
  type StudioCancelFrame,
  type StudioCancelReason,
  type StudioClientKind,
  type StudioProgressFrame,
  type StudioReplyFrame,
  type StudioToolCallContext,
  type StudioToolReach,
  type StudioToolResult,
  type StudioToolSpec,
  type StudioToolsetListing,
  type StudioToolsetOffer,
} from '../../../packages/studio-protocol/src/public'
import { toolError, type McpConnectionMetadata } from '../../shared/modules/mcp-tools'
import type { ClientToolsetStore, ConversationRef } from './client-toolset-store'
import { copy } from '../../shared/copy'

// The server's half of client tools: who offers what, who may see it, which
// client a call goes to, and what happens to a call when its client goes
// away. Transport-free: a connection is a `send` and an id, a call is a
// promise, and the gateway and the RPC each hold one end.
//
// The unit is a connection. When a connection drops, its offers go with it,
// and every call that it was running is answered at once: the agent is told
// that the client went away and that the action may or may not have finished.
// Nothing is retried, and nothing waits for the client to come back.
//
// A tool that needs a real machine (the toolsets that the desktop's shell
// offers) goes to the conversation's active client when that client of the
// owner's offers it, otherwise to the home client, and otherwise to whichever
// other client offers it most recently. Every other toolset goes
// to the client that offered it most recently. Which client is the active
// client and which is the home client are each decided in one function below.
//
// Nothing is ever taken back from an agent's list here (that is the gateway's
// catalog); a tool whose client has gone answers one sentence saying so.

export type ClientToolInstanceInfo = {
  clientId: string
  clientName: string
  kind: StudioClientKind
  instanceId: string
}

/** One client connection, as the RPC hands it to the registry. */
export type ClientToolConnection = ClientToolInstanceInfo & {
  connectionId: string
  owner: boolean
  /**
   * The home client: the desktop client on the server's own machine, which
   * reaches it over the port that main holds (or the front door's stream).
   */
  home?: boolean
  /**
   * The toolsets reserved for Studio's own shell this connection may offer:
   * `'all'` for the shell, a list for a client that may offer only some (a
   * web client offers the canvas), none for an app.
   */
  shell: 'all' | readonly string[] | null
  /** Whether what it offers is audited. Studio's own shell, over its own port, is the app rather than a client of it. */
  audited: boolean
  send(frame: StudioCallFrame | StudioCancelFrame): void
}

/** Who is calling a client tool: an agent's gateway connection. */
export type ClientToolCaller = {
  /** The gateway connection, for its in-flight bound and `agent_gone`. */
  gatewayConnectionId: string
  metadata: McpConnectionMetadata
  /**
   * The conversation this connection belongs to, proven by its launch token.
   * Never what the connection declared: a declared identity is only a claim.
   */
  conversation?: ConversationRef
}

/** A tool as the gateway lists it to agents. */
export type ClientToolDefinition = {
  toolset: string
  builtIn: boolean
  title: string
  description?: string
  tool: StudioToolSpec
  wireName: string
  mutates: boolean
}

export type ClientToolServedBy = { clientId: string; clientName: string; instanceId: string; kind: StudioClientKind }

export type ClientToolCallOutcome = { result: StudioToolResult; servedBy?: ClientToolServedBy }

/** Why an offer was refused, in the protocol's codes. */
export type ClientToolOfferRefusal = 'reserved_name' | 'name_taken' | 'busy' | 'too_large' | 'unavailable'

export type ClientToolOfferOutcome =
  | { ok: true; toolset: string; wireNames: string[]; reach: StudioToolReach }
  | { ok: false; code: ClientToolOfferRefusal; message: string; retryAfterMs?: number }

/** An offer or a withdrawal, as the RPC's audit records it: the toolset's name and size, never a tool's input or result. */
export type ClientToolAuditEntry = {
  clientId: string
  clientName: string
  tool: 'tools.offer' | 'tools.withdraw'
  toolset: string
  tools: number
  ok: boolean
  code?: string
}

export type ClientToolRegistryOptions = {
  store: ClientToolsetStore
  /**
   * Names a client may not offer because Studio serves them itself (its core
   * and module tools' families). Read on every offer, so a module enabled
   * later is covered.
   */
  servedFamilies: () => Iterable<string>
  /**
   * Every tool name Studio serves itself (`pull_request.link`). An MCP client
   * that takes no dot writes a tool `<toolset>_<tool>`, so an app's `pull` and
   * `request_link` would read as Studio's own; such an offer is refused. Read
   * on every offer.
   */
  servedTools?: () => Iterable<string>
  /** Names reserved beyond the protocol's floor (every module id). Read on every offer. */
  reservedNames?: () => Iterable<string>
  /** An app's reach, from its pairing. Owners name theirs on the offer. */
  reachOf?: (clientId: string) => StudioToolReach
  /** The client that started a conversation, read from its record. */
  startedBy?: (conversation: ConversationRef) => string | null
  /** Called whenever what agents may be listed changes: an offer, a withdrawal, a grant, a client gone. */
  onChange?: () => void
  /** Told on each RPC audit-worthy act; never input or results. */
  audit?: (entry: ClientToolAuditEntry) => void
  /**
   * An app offered a toolset name for the first time, and agents may now be
   * given its tools: the person hears of it once (decisions R82).
   */
  onFirstOffer?: (entry: {
    clientId: string
    clientName: string
    toolset: string
    title: string
    tools: number
  }) => void
  log?: (message: string) => void
  now?: () => number
}

/** The client that sent a conversation's latest message, and whether it is a desktop client. */
export type ActiveClient = { clientId: string; desktop: boolean }

type Offered = {
  offer: StudioToolsetOffer
  title: string
  reach: StudioToolReach
  builtIn: boolean
  offeredAt: number
  tools: Map<string, StudioToolSpec>
}

type Instance = ClientToolInstanceInfo & {
  owner: boolean
  home: boolean
  audited: boolean
  shell: ClientToolConnection['shell']
  connection: ClientToolConnection
  offers: Map<string, Offered>
  /** Offers and withdrawals in the last minute, for the rate limit. */
  offerTimes: number[]
  /** Whether it was ever sent a call, so a reply that comes late is a reply and not a frame out of place. */
  called: boolean
}

type Call = {
  id: string
  toolset: string
  tool: string
  wireName: string
  input: Record<string, unknown>
  caller: ClientToolCaller
  timeoutMs: number
  instance: Instance
  deadline: ReturnType<typeof setTimeout>
  onProgress?: (progress: { progress?: number; total?: number; message?: string }) => void
  settle: (outcome: ClientToolCallOutcome) => void
}

const BUSY_RETRY_MS = 500
const MAX_ACTIVE_CLIENTS = 4096

/** Whether a toolset needs a real machine: one of the toolsets that the desktop's shell offers. */
function needsRealMachine(builtIn: boolean): boolean {
  return builtIn
}

/**
 * Whether a call to a tool may change something. A shell's own tool says so
 * when it does; an app's is taken to unless it says it does not, so a
 * mutation an app forgot to mark is never taken for a read.
 */
function mutatesOf(builtIn: boolean, tool: StudioToolSpec): boolean {
  return builtIn ? tool.mutates === true : tool.mutates !== false
}

const OFFER_RATE_MESSAGE = copy.server.tools.clientToolRegistry.toolsetsMayBeOfferedOr(
  STUDIO_TOOL_LIMITS.offersPerMinute,
)

function failure(code: string, message: string, extra?: Record<string, unknown>): StudioToolResult {
  const result = toolError(code, message) as StudioToolResult
  if (extra) result.structuredContent = { ...result.structuredContent, ...extra }
  return result
}

export type ClientToolRegistry = ReturnType<typeof createClientToolRegistry>

export function createClientToolRegistry(options: ClientToolRegistryOptions) {
  const now = options.now ?? Date.now
  // By connection id.
  const instances = new Map<string, Instance>()
  const calls = new Map<string, Call>()
  // The newest definition of each toolset any client offered, kept after the
  // client goes: a catalog that listed a tool keeps describing it.
  const definitions = new Map<string, Offered>()
  // Why a toolset with no offer has none: its client withdrew it, or left.
  const lastGone = new Map<string, 'withdrawn' | 'disconnected'>()
  // The client that sent each conversation's latest message, while this
  // process runs. A conversation that no client sent to has none.
  const activeClients = new Map<string, ActiveClient>()
  const buckets = new Map<string, { tokens: number; at: number }>()
  let sequence = 0
  let closed = false
  const callPrefix = randomBytes(6).toString('hex')

  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...(options.onChange ? [options.onChange] : []), ...listeners]) {
      try {
        listener()
      } catch (error) {
        options.log?.(`A client tools listener threw: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  const conversationKey = (ref: ConversationRef) => `${ref.workspaceId}\u0000${ref.agentId}`
  const servedBy = (instance: Instance): ClientToolServedBy => ({
    clientId: instance.clientId,
    clientName: instance.clientName,
    instanceId: instance.instanceId,
    kind: instance.kind,
  })

  // ── Names and reach ───────────────────────────────────────────────────────

  // A family's head before its first `_` is reserved with it: a toolset has
  // no underscore, so `pull` is the only name whose flattened tools could
  // read as `pull_request`'s.
  function servedHere(name: string): boolean {
    for (const family of options.servedFamilies()) if (family === name || family.split('_')[0] === name) return true
    return false
  }
  /** The first of a toolset's tools whose flattened spelling is one Studio serves itself. */
  function flattenedClash(toolset: StudioToolsetOffer): string | null {
    if (!options.servedTools) return null
    const served = new Set<string>()
    for (const name of options.servedTools()) served.add(name.replaceAll('.', '_'))
    for (const tool of toolset.tools) {
      const flattened = `${toolset.name}_${tool.name}`
      if (served.has(flattened)) return flattened
    }
    return null
  }
  function reserved(name: string): boolean {
    if (STUDIO_RESERVED_TOOLSET_NAMES.includes(name)) return true
    for (const extra of options.reservedNames?.() ?? []) if (extra === name) return true
    return false
  }
  function mayOfferReserved(shell: ClientToolConnection['shell'], name: string): boolean {
    return shell === 'all' || (Array.isArray(shell) && shell.includes(name))
  }

  /** Whether an app toolset reaches this caller. Built-ins reach every caller, as today. */
  function reaches(toolset: string, caller: ClientToolCaller): boolean {
    if (isStudioBuiltInToolset(toolset) || reserved(toolset)) return true
    // A paired device reaches an app's tools only when it is the owner's own.
    if (caller.metadata.kind === 'remote-tailnet' && caller.metadata.ownersDevice !== true) return false
    const binding = options.store.binding(toolset)
    if (!binding) return false
    const reach = reachFor(binding.clientId, toolset)
    if (reach === 'all') return true
    const conversation = caller.conversation
    if (!conversation) return false
    if (options.startedBy?.(conversation) === binding.clientId) return true
    return binding.conversations.some(
      (ref) => ref.workspaceId === conversation.workspaceId && ref.agentId === conversation.agentId,
    )
  }

  function reachFor(clientId: string, toolset: string): StudioToolReach {
    // An owner's reach is the one its newest offer named.
    const offered = definitions.get(toolset)
    if (clientId === 'owner') return offered?.reach ?? 'own'
    return options.reachOf?.(clientId) ?? 'own'
  }

  // ── Instances ─────────────────────────────────────────────────────────────

  /** The connected clients that offer a toolset. */
  function offering(toolset: string): Instance[] {
    return [...instances.values()].filter((instance) => instance.offers.has(toolset))
  }

  function sentCount(instance: Instance): number {
    let count = 0
    for (const call of calls.values()) if (call.instance === instance) count++
    return count
  }

  function connectionOf(connectionId: string): Instance | null {
    return instances.get(connectionId) ?? null
  }

  /** A connection said hello and may offer tools. */
  function attach(connection: ClientToolConnection): void {
    if (closed) return
    instances.set(connection.connectionId, {
      clientId: connection.clientId,
      clientName: connection.clientName,
      kind: connection.kind,
      instanceId: connection.instanceId,
      owner: connection.owner,
      home: connection.home === true,
      audited: connection.audited,
      shell: connection.shell,
      connection,
      offers: new Map(),
      offerTimes: [],
      called: false,
    })
  }

  /**
   * A connection closed. Its offers go at once, and every call that it was
   * running is answered now: it may or may not have finished, and it is not
   * tried again anywhere.
   */
  function detach(connectionId: string): void {
    const instance = instances.get(connectionId)
    if (!instance) return
    instances.delete(connectionId)
    for (const toolset of instance.offers.keys()) if (!offering(toolset).length) lastGone.set(toolset, 'disconnected')
    const hadOffers = instance.offers.size > 0
    instance.offers.clear()
    for (const call of [...calls.values()])
      if (call.instance === instance)
        finish(
          call,
          failure(
            'client_disconnected',
            copy.server.tools.clientToolRegistry.itMayOrMayNot(
              copy.server.tools.clientToolRegistry.disconnectedWhileRunning(instance.clientName, call.wireName),
            ),
          ),
        )
    if (hadOffers) changed()
  }

  function safeSend(connection: ClientToolConnection, frame: StudioCallFrame | StudioCancelFrame): void {
    try {
      connection.send(frame)
    } catch (error) {
      options.log?.(`A client tool frame could not be sent: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ── Offers ────────────────────────────────────────────────────────────────

  function rateLimited(instance: Instance): number | null {
    const at = now()
    instance.offerTimes = instance.offerTimes.filter((time) => at - time < 60_000)
    if (instance.offerTimes.length >= STUDIO_TOOL_LIMITS.offersPerMinute)
      return Math.max(1, 60_000 - (at - instance.offerTimes[0]))
    instance.offerTimes.push(at)
    return null
  }

  function appToolsetCount(instance: Instance): number {
    let count = 0
    for (const offered of instance.offers.values()) if (!offered.builtIn) count++
    return count
  }

  function appToolCount(except: string): number {
    let count = 0
    const counted = new Set<string>()
    for (const instance of instances.values())
      for (const [name, offered] of instance.offers) {
        if (offered.builtIn || name === except || counted.has(name)) continue
        counted.add(name)
        count += offered.tools.size
      }
    return count
  }

  function offer(
    connectionId: string,
    toolset: StudioToolsetOffer,
    requestedReach?: StudioToolReach,
  ): ClientToolOfferOutcome {
    const instance = connectionOf(connectionId)
    if (!instance)
      return {
        ok: false,
        code: 'unavailable',
        message: copy.server.tools.clientToolRegistry.thisConnectionCannotOfferTools,
      }
    const audit = (ok: boolean, code?: string) =>
      instance.audited &&
      options.audit?.({
        clientId: instance.clientId,
        clientName: instance.clientName,
        tool: 'tools.offer',
        toolset: toolset.name,
        tools: toolset.tools.length,
        ok,
        ...(code ? { code } : {}),
      })
    const refuse = (code: ClientToolOfferRefusal, message: string, retryAfterMs?: number): ClientToolOfferOutcome => {
      audit(false, code)
      return { ok: false, code, message, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) }
    }
    const name = toolset.name
    // A name Studio serves itself is no one's to shadow, its own shell's included.
    if (servedHere(name))
      return refuse('reserved_name', copy.server.tools.clientToolRegistry.buildDogServesToolsItself(name))
    const clash = flattenedClash(toolset)
    if (clash) return refuse('reserved_name', copy.server.tools.clientToolRegistry.buildDogServesAToolAgents(clash))
    const builtIn = reserved(name)
    if (builtIn && !mayOfferReserved(instance.shell, name))
      return refuse('reserved_name', copy.server.tools.clientToolRegistry.isReservedForBuildDogsOwn(name))
    const retryAfterMs = rateLimited(instance)
    if (retryAfterMs !== null) return refuse('busy', OFFER_RATE_MESSAGE, retryAfterMs)
    // The bound is on a client's own toolsets. The reserved names the shell
    // offers are a fixed list, and the WSL front door offers a server more of
    // them than the bound holds: the shell's six and the Windows side's own.
    if (!builtIn && !instance.offers.has(name) && appToolsetCount(instance) >= STUDIO_TOOL_LIMITS.toolsetsPerConnection)
      return refuse(
        'too_large',
        copy.server.tools.clientToolRegistry.aClientMayOfferAt(STUDIO_TOOL_LIMITS.toolsetsPerConnection),
      )
    if (!builtIn && appToolCount(name) + toolset.tools.length > STUDIO_TOOL_LIMITS.appToolsPerServer)
      return refuse(
        'busy',
        copy.server.tools.clientToolRegistry.appsMayGiveAgentsAt(STUDIO_TOOL_LIMITS.appToolsPerServer),
      )
    const title = toolset.title ?? (builtIn ? name : instance.clientName.slice(0, STUDIO_TOOL_LIMITS.titleChars))
    let firstOffer = false
    if (!builtIn) {
      const binding = options.store.binding(name)
      if (binding && binding.clientId !== instance.clientId)
        return refuse('name_taken', copy.server.tools.clientToolRegistry.anotherAppAlreadyGivesAgents(name))
      firstOffer = binding === null && !instance.owner
      try {
        options.store.bind(name, instance.clientId, title)
      } catch (error) {
        options.log?.(`A toolset name could not be bound: ${error instanceof Error ? error.message : String(error)}`)
        return refuse('unavailable', copy.server.tools.clientToolRegistry.buildDogCouldNotRecordThat2)
      }
    }
    const reach: StudioToolReach = builtIn
      ? 'all'
      : instance.owner
        ? (requestedReach ?? 'own')
        : (options.reachOf?.(instance.clientId) ?? 'own')
    const offered: Offered = {
      offer: toolset,
      title,
      reach,
      builtIn,
      offeredAt: now(),
      tools: new Map(toolset.tools.map((tool) => [tool.name, tool])),
    }
    instance.offers.set(name, offered)
    definitions.set(name, offered)
    lastGone.delete(name)
    audit(true)
    if (firstOffer)
      try {
        options.onFirstOffer?.({
          clientId: instance.clientId,
          clientName: instance.clientName,
          toolset: name,
          title,
          tools: toolset.tools.length,
        })
      } catch (error) {
        options.log?.(`A first-offer listener threw: ${error instanceof Error ? error.message : String(error)}`)
      }
    changed()
    return {
      ok: true,
      toolset: name,
      wireNames: toolset.tools.map((tool) => studioToolWireName(name, tool.name)),
      reach,
    }
  }

  function withdraw(
    connectionId: string,
    toolset: string,
  ):
    | { ok: true; withdrawn: boolean }
    | { ok: false; code: 'unavailable' | 'not_offered' | 'busy'; message: string; retryAfterMs?: number } {
    const instance = connectionOf(connectionId)
    if (!instance)
      return {
        ok: false,
        code: 'unavailable',
        message: copy.server.tools.clientToolRegistry.thisConnectionCannotOfferTools,
      }
    const held = instance.offers.get(toolset)
    if (!held)
      return {
        ok: false,
        code: 'not_offered',
        message: copy.server.tools.clientToolRegistry.thisConnectionDoesNotOffer(toolset),
      }
    const retryAfterMs = rateLimited(instance)
    if (retryAfterMs !== null) return { ok: false, code: 'busy', message: OFFER_RATE_MESSAGE, retryAfterMs }
    instance.offers.delete(toolset)
    if (!offering(toolset).length) lastGone.set(toolset, 'withdrawn')
    // A call sent before may still be answered.
    if (instance.audited)
      options.audit?.({
        clientId: instance.clientId,
        clientName: instance.clientName,
        tool: 'tools.withdraw',
        toolset,
        tools: held.tools.size,
        ok: true,
      })
    changed()
    return { ok: true, withdrawn: true }
  }

  // ── What agents see ───────────────────────────────────────────────────────

  /** Every client tool this caller may be listed, from a toolset someone offers now. */
  function visibleTools(caller: ClientToolCaller): ClientToolDefinition[] {
    const out: ClientToolDefinition[] = []
    const names = new Set<string>()
    for (const instance of instances.values()) for (const name of instance.offers.keys()) names.add(name)
    for (const name of names) {
      if (!reaches(name, caller)) continue
      const definition = definitions.get(name)
      if (definition) out.push(...describe(name, definition))
    }
    return out
  }

  function describe(toolset: string, offered: Offered): ClientToolDefinition[] {
    return [...offered.tools.values()].map((tool) => ({
      toolset,
      builtIn: offered.builtIn,
      title: offered.title,
      ...(offered.offer.description ? { description: offered.offer.description } : {}),
      tool,
      wireName: studioToolWireName(toolset, tool.name),
      mutates: mutatesOf(offered.builtIn, tool),
    }))
  }

  /** The newest definition of one wire name, offered now or not. */
  function definitionOf(toolset: string, tool: string): ClientToolDefinition | null {
    const offered = definitions.get(toolset)
    if (!offered) return null
    return describe(toolset, offered).find((definition) => definition.tool.name === tool) ?? null
  }

  /** Whether a toolset name is one a client may answer for: built in, reserved for the shell, or bound to a pairing. */
  /** A toolset a client may answer for. A family Studio serves itself is never one: no client may offer it. */
  function isKnownToolset(toolset: string): boolean {
    if (servedHere(toolset)) return false
    return isStudioBuiltInToolset(toolset) || reserved(toolset) || options.store.binding(toolset) !== null
  }

  function catalog(viewer: { clientId: string; owner: boolean }): StudioToolsetListing[] {
    const names = new Set<string>(definitions.keys())
    const listings: StudioToolsetListing[] = []
    for (const name of [...names].sort()) {
      const offered = definitions.get(name)!
      const binding = offered.builtIn ? null : options.store.binding(name)
      if (!offered.builtIn && !viewer.owner && binding?.clientId !== viewer.clientId) continue
      if (!offered.builtIn && !binding) continue
      listings.push({
        name,
        title: offered.title,
        builtIn: offered.builtIn,
        offeredBy: offering(name).map((instance) => ({
          clientName: instance.clientName,
          kind: instance.kind,
          instanceId: instance.instanceId,
          connected: true,
        })),
        tools: describe(name, offered).map((definition) => ({
          name: definition.tool.name,
          wireName: definition.wireName,
          mutates: definition.mutates,
        })),
      })
    }
    return listings
  }

  // ── Routing ───────────────────────────────────────────────────────────────

  /** The client that sent this caller's conversation its latest message, if any did. */
  function activeClientOf(caller: ClientToolCaller): ActiveClient | null {
    return caller.conversation ? (activeClients.get(conversationKey(caller.conversation)) ?? null) : null
  }

  /** Whether a client is the home client: the desktop client on the server's own machine. */
  function isHomeClient(instance: Instance): boolean {
    return instance.home && instance.kind === 'desktop'
  }

  /**
   * Whether a connection is the active client's own: of the owner's, with its
   * client id, and a desktop client exactly when the sender was one. So a
   * browser tab that the person sent from takes the canvas that it offers.
   */
  function isActiveClient(instance: Instance, active: ActiveClient | null): boolean {
    return (
      active !== null &&
      instance.owner &&
      instance.clientId === active.clientId &&
      (instance.kind === 'desktop') === active.desktop
    )
  }

  /** Of several clients, the one that offered the toolset most recently. */
  function newest(list: Instance[], toolset: string): Instance | null {
    let best: Instance | null = null
    for (const instance of list)
      if (!best || instance.offers.get(toolset)!.offeredAt >= best.offers.get(toolset)!.offeredAt) best = instance
    return best
  }

  /**
   * Where one call goes. A tool that needs a real machine goes to the active
   * client when it is the owner's and offers the tool, otherwise to the home
   * client. Any other offer, and a real-machine tool that neither of those
   * offers (the canvas of a browser tab), goes to the client that offered it
   * most recently.
   */
  function route(caller: ClientToolCaller, toolset: string, tool: string): Instance | null {
    const list = offering(toolset).filter((instance) => instance.offers.get(toolset)!.tools.has(tool))
    if (!list.length) return null
    if (needsRealMachine(list[0].offers.get(toolset)!.builtIn)) {
      const active = activeClientOf(caller)
      const chosen =
        newest(
          list.filter((instance) => isActiveClient(instance, active)),
          toolset,
        ) ?? newest(list.filter(isHomeClient), toolset)
      if (chosen) return chosen
    }
    return newest(list, toolset)
  }

  // ── Calls ─────────────────────────────────────────────────────────────────

  /** A toolset's title for an agent, offered now or not: its newest offer's, its binding's, or its name. */
  function titleOf(toolset: string): string {
    return definitions.get(toolset)?.title ?? options.store.binding(toolset)?.title ?? toolset
  }

  function unavailable(toolset: string, tool: string): StudioToolResult {
    const wireName = studioToolWireName(toolset, tool)
    const definition = definitions.get(toolset)
    const title = titleOf(toolset)
    const gone = lastGone.get(toolset)
    if (definition && offering(toolset).length > 0)
      // Offered, but not this tool any more.
      return failure('tool_withdrawn', copy.server.tools.clientToolRegistry.noLongerOffers2(title, wireName))
    if (gone === 'withdrawn' && !isStudioBuiltInToolset(toolset))
      return failure('tool_withdrawn', copy.server.tools.clientToolRegistry.noLongerOffers2(title, wireName))
    if (isStudioBuiltInToolset(toolset))
      return failure('client_unavailable', copy.server.tools.clientToolRegistry.noDesktopIsConnected(toolset, title))
    return failure('client_unavailable', copy.server.tools.clientToolRegistry.isNotRunningStartIt(title, wireName))
  }

  function takeToken(clientId: string): boolean {
    const at = now()
    const bucket = buckets.get(clientId) ?? { tokens: STUDIO_TOOL_LIMITS.callBurstPerApp, at }
    bucket.tokens = Math.min(
      STUDIO_TOOL_LIMITS.callBurstPerApp,
      bucket.tokens + ((at - bucket.at) / 1000) * STUDIO_TOOL_LIMITS.callsPerSecondPerApp,
    )
    bucket.at = at
    buckets.set(clientId, bucket)
    if (bucket.tokens < 1) return false
    bucket.tokens -= 1
    return true
  }

  function busy(name: string): ClientToolCallOutcome {
    return {
      result: failure('busy', copy.server.tools.clientToolRegistry.isBusyRetryShortly(name), {
        retryAfterMs: BUSY_RETRY_MS,
      }),
    }
  }

  function contextFor(call: Call): StudioToolCallContext {
    const metadata = call.caller.metadata
    const connection: StudioToolCallContext['connection'] = { kind: metadata.kind }
    for (const key of ['workspaceId', 'agentId', 'agentName', 'cliId'] as const)
      if (metadata[key]) connection[key] = metadata[key]
    // A paired device's identity is the shell's business, not an app's.
    if (call.instance.shell !== null) {
      if (metadata.deviceId) connection.deviceId = metadata.deviceId
      if (metadata.deviceName) connection.deviceName = metadata.deviceName
    }
    return {
      connection,
      ...(call.caller.conversation
        ? {
            conversation: {
              workspaceId: call.caller.conversation.workspaceId,
              agentId: call.caller.conversation.agentId,
            },
          }
        : {}),
    }
  }

  function send(call: Call): void {
    call.instance.called = true
    safeSend(call.instance.connection, {
      t: 'call',
      id: call.id,
      toolset: call.toolset,
      tool: call.tool,
      input: call.input,
      context: contextFor(call),
      timeoutMs: call.timeoutMs,
    })
  }

  function finish(call: Call, result: StudioToolResult): void {
    if (calls.get(call.id) !== call) return
    calls.delete(call.id)
    clearTimeout(call.deadline)
    call.settle({ result, servedBy: servedBy(call.instance) })
  }

  /** Stop waiting for a call: the agent is answered at once, and its client told, since its handler may still be running. */
  function cancel(call: Call, reason: StudioCancelReason, result: StudioToolResult): void {
    if (calls.get(call.id) !== call) return
    safeSend(call.instance.connection, { t: 'cancel', id: call.id, reason })
    finish(call, result)
  }

  /**
   * Run one client tool for an agent. Always answers a tool result: the
   * client's, or one sentence saying why there is none.
   */
  function call(input: {
    caller: ClientToolCaller
    toolset: string
    tool: string
    args: Record<string, unknown>
    signal?: AbortSignal
    onProgress?: Call['onProgress']
  }): Promise<ClientToolCallOutcome> {
    const { caller, toolset, tool } = input
    const wireName = studioToolWireName(toolset, tool)
    if (closed)
      return Promise.resolve({
        result: failure('client_unavailable', copy.server.tools.clientToolRegistry.buildDogIsShuttingDown),
      })
    if (!reaches(toolset, caller)) {
      const title = titleOf(toolset)
      return Promise.resolve({
        result: failure('client_unavailable', copy.server.tools.clientToolRegistry.hasNotBeenOpenedTo(title, wireName)),
      })
    }
    const instance = route(caller, toolset, tool)
    if (!instance) return Promise.resolve({ result: unavailable(toolset, tool) })
    const definition = instance.offers.get(toolset)!
    const spec = definition.tools.get(tool)!
    let running = 0
    for (const other of calls.values()) if (other.caller.gatewayConnectionId === caller.gatewayConnectionId) running++
    if (running >= STUDIO_TOOL_LIMITS.callsInFlightPerAgent) return Promise.resolve(busy(instance.clientName))
    if (sentCount(instance) >= STUDIO_TOOL_LIMITS.callsInFlightPerConnection)
      return Promise.resolve(busy(instance.clientName))
    if (!instance.owner && !takeToken(instance.clientId)) return Promise.resolve(busy(instance.clientName))
    const timeoutMs = spec.timeoutMs ?? STUDIO_TOOL_LIMITS.defaultTimeoutMs
    return new Promise<ClientToolCallOutcome>((resolve) => {
      const id = `${callPrefix}-${++sequence}`
      const entry: Call = {
        id,
        toolset,
        tool,
        wireName,
        input: input.args,
        caller,
        timeoutMs,
        instance,
        deadline: setTimeout(() => {
          const current = calls.get(id)
          if (!current) return
          cancel(
            current,
            'timeout',
            failure(
              'timeout',
              copy.server.tools.clientToolRegistry.didNotAnswerWithinS(
                current.instance.clientName,
                wireName,
                Math.round(timeoutMs / 1000),
              ),
            ),
          )
        }, timeoutMs + STUDIO_TOOL_LIMITS.timeoutSlackMs),
        ...(input.onProgress ? { onProgress: input.onProgress } : {}),
        settle: resolve,
      }
      entry.deadline.unref?.()
      calls.set(id, entry)
      if (input.signal) {
        const abort = () => {
          const current = calls.get(id)
          if (current)
            cancel(current, 'interrupted', failure('cancelled', copy.server.tools.clientToolRegistry.cancelled))
        }
        // Aborted before it was sent: there is nothing for the client to stop.
        if (input.signal.aborted) {
          finish(entry, failure('cancelled', copy.server.tools.clientToolRegistry.cancelled))
          return
        }
        input.signal.addEventListener('abort', abort, { once: true })
      }
      send(entry)
    })
  }

  /** A client's answer. One for a call already answered, or not this connection's, is dropped and logged. */
  function reply(connectionId: string, frame: StudioReplyFrame): void {
    const instance = connectionOf(connectionId)
    const call = calls.get(frame.id)
    if (!call || !instance || call.instance !== instance) {
      options.log?.(
        `A reply to client tool call ${frame.id.slice(0, 64)} arrived after it was answered, or from another client; dropped.`,
      )
      return
    }
    if (!frame.ok) {
      finish(call, failure(frame.error.code, frame.error.message))
      return
    }
    if (studioUtf8Length(JSON.stringify(frame)) > STUDIO_MAX_TOOL_RESULT_BYTES) {
      finish(call, failure('too_large', copy.server.tools.clientToolRegistry.sAnswerWasTooLarge(call.wireName)))
      return
    }
    finish(call, frame.result)
  }

  /**
   * A reply under a call's id whose body Studio could not read: the call is
   * answered `invalid_result` rather than left to its deadline.
   */
  function unreadableReply(connectionId: string, id: string): void {
    const instance = connectionOf(connectionId)
    const call = calls.get(id)
    if (!call || !instance || call.instance !== instance) return
    finish(
      call,
      failure(
        'invalid_result',
        copy.server.tools.clientToolRegistry.answeredInAShapeBuildDog(instance.clientName, call.wireName),
      ),
    )
  }

  function progress(connectionId: string, frame: StudioProgressFrame): void {
    const instance = connectionOf(connectionId)
    const call = calls.get(frame.id)
    if (!call || !instance || call.instance !== instance) return
    const { t: _t, id: _id, ...update } = frame
    try {
      call.onProgress?.(update)
    } catch {
      // A listener's failure is its own.
    }
  }

  /** The turn was interrupted: every call it was waiting on is answered `cancelled`. */
  function cancelCallsFor(conversation: ConversationRef): number {
    let count = 0
    for (const entry of [...calls.values()])
      if (
        entry.caller.conversation?.workspaceId === conversation.workspaceId &&
        entry.caller.conversation.agentId === conversation.agentId
      ) {
        cancel(entry, 'interrupted', failure('cancelled', copy.server.tools.clientToolRegistry.cancelled))
        count++
      }
    return count
  }

  /** An agent's gateway connection closed: its calls are cancelled. */
  function gatewayConnectionClosed(gatewayConnectionId: string): void {
    for (const entry of [...calls.values()])
      if (entry.caller.gatewayConnectionId === gatewayConnectionId)
        cancel(entry, 'agent_gone', failure('cancelled', copy.server.tools.clientToolRegistry.cancelled))
  }

  /** A client sent a conversation a message: it is that conversation's active client now. */
  function noteSent(conversation: ConversationRef, sender: ActiveClient): () => void {
    const key = conversationKey(conversation)
    const before = activeClients.get(key)
    const entry = { clientId: sender.clientId, desktop: sender.desktop }
    activeClients.delete(key)
    activeClients.set(key, entry)
    while (activeClients.size > MAX_ACTIVE_CLIENTS) activeClients.delete(activeClients.keys().next().value!)
    // Undone when the send is refused, unless another client has sent since.
    return () => {
      if (activeClients.get(key) !== entry) return
      activeClients.delete(key)
      if (before) activeClients.set(key, before)
    }
  }

  /** Open one conversation to one app toolset, or close it. Answers the toolsets it is open to. */
  function grant(
    conversation: ConversationRef,
    toolset: string,
    granted: boolean,
  ): { ok: true; grants: string[] } | { ok: false; code: 'not_offered' | 'unavailable'; message: string } {
    const binding = options.store.binding(toolset)
    if (!binding || isStudioBuiltInToolset(toolset))
      return {
        ok: false,
        code: 'not_offered',
        message: copy.server.tools.clientToolRegistry.noAppGivesAgentsTools(toolset),
      }
    try {
      options.store.setGranted(toolset, conversation, granted)
    } catch (error) {
      options.log?.(`A toolset grant could not be saved: ${error instanceof Error ? error.message : String(error)}`)
      return {
        ok: false,
        code: 'unavailable',
        message: copy.server.tools.clientToolRegistry.buildDogCouldNotRecordThat,
      }
    }
    changed()
    return { ok: true, grants: options.store.grantsOf(conversation) }
  }

  /**
   * A pairing was revoked: its names are released, the person's grants to
   * them go, and its instances with everything they held. Answers the names
   * it held, so the approval rules naming them can go too.
   */
  function forgetClient(clientId: string): string[] {
    for (const instance of [...instances.values()]) {
      if (instance.clientId !== clientId) continue
      instances.delete(instance.connection.connectionId)
      for (const entry of [...calls.values()])
        if (entry.instance === instance)
          finish(
            entry,
            failure(
              'client_unavailable',
              copy.server.tools.clientToolRegistry.isNoLongerPairedWith(instance.clientName),
            ),
          )
    }
    let names: string[] = []
    try {
      names = options.store.forgetClient(clientId)
    } catch (error) {
      options.log?.(
        `A revoked app's toolset names could not be released: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    for (const name of names) {
      definitions.delete(name)
      lastGone.delete(name)
    }
    buckets.delete(clientId)
    changed()
    return names
  }

  /** Settles once every named toolset has an offer from a connected client, or the wait runs out. */
  function whenOffered(toolsets: readonly string[], timeoutMs: number): Promise<boolean> {
    const ready = () => toolsets.every((name) => offering(name).length > 0)
    if (ready()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const started = now()
      const poll = setInterval(() => {
        if (ready() || closed || now() - started >= timeoutMs) {
          clearInterval(poll)
          resolve(ready())
        }
      }, 25)
      poll.unref?.()
    })
  }

  function close(): void {
    if (closed) return
    closed = true
    for (const entry of [...calls.values()])
      cancel(
        entry,
        'shutting_down',
        failure('client_unavailable', copy.server.tools.clientToolRegistry.buildDogIsShuttingDown),
      )
    instances.clear()
  }

  return {
    attach,
    detach,
    offer,
    withdraw,
    reply,
    unreadableReply,
    progress,
    call,
    cancelCallsFor,
    gatewayConnectionClosed,
    noteSent,
    /** The client that sent a conversation's latest message, or null when none is on record. */
    activeClientOf: (conversation: ConversationRef): ActiveClient | null =>
      activeClients.get(conversationKey(conversation)) ?? null,
    grant,
    grantsOf: (conversation: ConversationRef) => options.store.grantsOf(conversation),
    forgetClient,
    visibleTools,
    definitionOf,
    isKnownToolset,
    reaches,
    catalog,
    whenOffered,
    close,
    /** The instance a connection belongs to, for the RPC's own bookkeeping. */
    instanceOf: (connectionId: string): ClientToolInstanceInfo | null => {
      const instance = connectionOf(connectionId)
      return instance
        ? {
            clientId: instance.clientId,
            clientName: instance.clientName,
            kind: instance.kind,
            instanceId: instance.instanceId,
          }
        : null
    },
    /**
     * Whether a connection's process may be answering calls: it offers a
     * toolset, or a call was sent to it. A reply from any other is out of place.
     */
    mayAnswer: (connectionId: string): boolean => {
      const instance = connectionOf(connectionId)
      if (!instance) return false
      // One it called may answer after the call was settled, or after it
      // withdrew the toolset: that reply is dropped, not the connection.
      return instance.offers.size > 0 || instance.called
    },
    /** How many calls are waiting on clients, for tests and diagnostics. */
    pendingCalls: () => calls.size,
    /**
     * The toolsets one paired client's name is bound to, and how each stands
     * now: offered by a connected process, or not offered.
     */
    toolsetsOf(clientId: string): Array<{
      name: string
      title: string
      tools: number
      state: 'offered' | 'not_offered'
    }> {
      return options.store
        .bindings()
        .filter((binding) => binding.clientId === clientId)
        .map((binding) => {
          const definition = definitions.get(binding.toolset)
          return {
            name: binding.toolset,
            title: definition?.title ?? binding.title,
            tools: definition?.tools.size ?? 0,
            state: offering(binding.toolset).length ? ('offered' as const) : ('not_offered' as const),
          }
        })
    },
    /** Something the registry reads changed outside it (an app's reach): every catalog looks again. */
    refresh(): void {
      changed()
    },
    /** Hear every change to what is offered, granted or gone. Returns the unsubscriber. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

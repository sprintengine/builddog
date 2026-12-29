import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { extensionCommandRuns } from '../extensions/events/command-runs'

import {
  STUDIO_HELLO_TIMEOUT_MS,
  STUDIO_MAX_CLIENT_FRAME_BYTES,
  STUDIO_MAX_FRAME_BYTES,
  STUDIO_METHODS,
  STUDIO_TOPICS,
  STUDIO_UPDATE_SESSION_CAPABILITY,
  STUDIO_UPDATE_SESSION_METHODS,
  studioIncompatibility,
  isStudioMethod,
  isStudioTopic,
  parseStudioClientFrame,
  parseStudioTopicParams,
  studioClientFrameIds,
  authorizeStudioTopic,
  projectTerminalSession,
  studioGrantPrincipal,
  studioRefusedGrantName,
  studioWireFrames,
  type ConversationServerFrame,
  type StudioByeCode,
  type StudioClientInfo,
  type StudioConversationKey,
  type StudioErrorBody,
  type StudioFollowedTopic,
  type StudioGrant,
  type StudioRequestFrame,
  type StudioServerFrame,
  type StudioPushTopic,
  type StudioSubscribeFrame,
  type StudioTopic,
  type StudioTopicParams,
  type StudioTopicPayload,
  type StudioWelcomeFrame,
  type TerminalOutputEvent,
} from '../../../packages/studio-protocol/src/public'
import { refusedOutsideWindow, WINDOW_ONLY } from './studio-browser-reach'
import type { StudioAccessDomain } from './studio-access'
import { currentMesh, currentTailnet, type StudioTailnetDomain } from './studio-tailnet'
import type { ConversationEvent, ConversationKey, ConversationSessionFrame } from '../../shared/conversation-runtime'
import {
  CONVERSATION_WIRE_EVENT_BYTES,
  conversationDeltaKey,
  conversationSnapshotParts,
  projectConversationEvent,
  type ConversationSnapshotFrame,
} from '../conversation-stream-shaping'
import {
  studioClientEvent,
  studioErrorId,
  studioRuntimeCommandId,
  type StudioRpcAnswer,
  type StudioRpcRouter,
} from './studio-rpc-router'
import { notServed } from './studio-rpc-answers'
import type { ClientToolConnection, ClientToolRegistry } from '../tools/client-tool-registry'
import type { StudioPullRequests } from '../pull-requests/pull-request-domain'
import type { StudioLocalServers } from '../local-servers/local-server-domain'
import type { StudioWebDevicesDomain } from './studio-web-devices'
import type { StudioWebTabDomain } from './studio-web-tab'
import type { StudioModules } from './studio-modules'
import type { ExtensionEvents } from '../extensions/events/extension-events'
import { invokerOfGrant } from '../extensions/hooks/hook-invokers'
import { isExtensionEventName } from '../../../packages/extension-sdk/src/events'
import type { StudioTerminalFollow, StudioTerminals } from '../terminals/studio-terminals'
import type { CliRuntimes } from '../../main/cli-runtimes'
import type { StudioAgentSettings } from '../agent-settings/agent-settings-domain'
import type { StudioProjectsDomain } from './studio-projects'
import type { StudioResidents } from './studio-residents'
import type { StudioResidentComputer } from './studio-resident-computer'
import type { StudioSchedulesDomain } from '../schedules/schedules-domain'
import type { StudioChatStores } from '../chat-stores/chat-stores-domain'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import type { StudioAgentSkills } from '../core/studio-agent-skills'
import type { HomeMachineService } from '../home-machine/home-machine-service'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'
import type { SharedPlacesService } from '../places/shared-places-service'
import { agentSurfaceInvokerOfGrant, extensionInvokerOfGrant, surfaceInvokerOfGrant } from './extension-invokers'
import type { AgentSecrets } from '../agent-secrets/agent-secrets'
import type { Artifacts } from '../artifacts/artifacts'
import type { AgentSurfaces } from '../agent-surfaces/agent-surfaces'
import type {
  StudioAuditEntry,
  StudioAuthenticator,
  StudioChatBackend,
  StudioChatRef,
  StudioConversationBackend,
  StudioRequestContext,
  StudioWorkBudget,
} from './studio-rpc-types'

// One client's connection to the Studio RPC: newline-delimited JSON on a
// stream socket, a `hello` first, then requests and subscriptions multiplexed
// until either end closes.
//
// The outbound side is the tailnet conversation lane's, applied to many
// streams at once. A join's replay — a snapshot, or the events after a cursor,
// then the fence — is queued as one paced unit that does not count against the
// bound on live frames behind it, so a large catch-up is never mistaken for a
// reader that stopped. Live frames waiting behind a slow reader merge where
// they can (consecutive deltas of one message; a tool's newer partial output
// replaces its older one), so a streaming reply is one entry however long the
// reader stalls. A reader that stops reading outgrows the bound and is sent
// `bye resync_required` with a growing delay, then closed; it reconnects and
// resumes from its cursors. Writes wait for the socket to drain, so what is
// waiting is in the queue the bound measures and not in the socket's buffer.
//
// The stream need not be the owner socket. Studio's own windows each reach
// the RPC over a WebSocket to the window listener (`studio-window-listener.ts`),
// admitted by a ticket main asked for; the shell's own session comes over a
// port main holds (`studio-frame-port.ts`). A window's connections are the
// app's own chat view (`ownWindow`): what they are sent is not redacted, and
// what they do is not audited, as over IPC.
//
// A connection whose grant may offer tools is also one end of the client
// tools registry: Studio sends it `call` and `cancel` frames for the tools it
// offered, and it answers with `reply` and `progress`. Those two are never
// answered: one in the wrong shape is logged and dropped, and one from a
// connection that never could have been sent a call is a frame out of place.

// A hello is small; a first line bigger than this is not a Studio client.
const MAX_HELLO_BYTES = 64 * 1024
// A client frame over the protocol's cap is skipped and refused, not
// buffered; one beyond this is not a Studio client and closes.
const MAX_SKIPPED_CLIENT_FRAME_BYTES = 16 * 1024 * 1024
const MAX_LIVE_FRAMES = 1024
const MAX_LIVE_BYTES = 4 * 1024 * 1024
const MAX_LIVE_BYTES_BEHIND_REPLAY = 16 * 1024 * 1024
const MAX_BULK_BYTES = 48 * 1024 * 1024
// One logical response (a tool detail, a diff) above this is not sent at all.
const MAX_LOGICAL_FRAME_BYTES = 32 * 1024 * 1024
const MAX_IN_FLIGHT_READS = 8
const MAX_IN_FLIGHT_COMMANDS = 32
// A window follows every chat it shows, whichever machine it is a window of,
// so every client has the same bound on streams, and it is there to stop a
// runaway, not to pace a view. Another machine's window once had 32, and a
// person with more chats than that on the far machine was told that too many
// streams were open (owner ruling 2026-12-08).
const MAX_SUBSCRIPTIONS = 512
// Studio's own window asks what its IPC asked, which never answered busy: a
// transcript checks every file it links. Its bounds on requests are there to
// stop a runaway too.
const OWN_WINDOW_MAX_IN_FLIGHT = 512
// A terminal's output queued behind a slow reader past this is dropped and the
// pane is sent its screen again instead: the connection is not given up for one
// terminal that printed faster than it could be read.
const MAX_TERMINAL_QUEUED_BYTES = 1024 * 1024
const BUSY_RETRY_MS = 250
const SUBSCRIBE_RETRY_MS = 2_000
// How long a closing connection waits for the client to read its `bye`.
const BYE_GRACE_MS = 1_000
// File searches are kept by main per caller number; a connection's numbers
// start well clear of any window's webContents id, which counts up from 1.
let nextSlot = 1_000_000_000

export type StudioRpcConnection = {
  readonly connectionId: string
  /** The client this connection authenticated as, once it has. */
  clientId(): string | null
  /** Tell the client why, then close. */
  bye(code: StudioByeCode, message: string, retryAfterMs?: number): void
  isClosed(): boolean
}

/** What a connection's streams are fed from, the same for every connection of one Studio. */
export type StudioRpcStreamSources = {
  backend: StudioConversationBackend
  /** The chat surface: its push streams, and the file searches a closed connection leaves behind. */
  chat?: () => StudioChatBackend | null
  /** The client tools registry, when this Studio serves client tools. */
  tools?: ClientToolRegistry
  /** The pull requests the conversations opened: the `pullRequests.changed` stream. */
  pullRequests?: StudioPullRequests
  /** The local servers the conversations started: the `localServers.changed` stream. */
  localServers?: StudioLocalServers
  /** What this Studio's modules say: the `extension.events` and `extension.notifications` streams. */
  modules?: StudioModules
  /** The surfaces that chats' agents drew: the `agentSurfaces.surface` stream. */
  agentSurfaces?: Pick<AgentSurfaces, 'open'>
  /** The secrets that chats' agents ask for: the `agentSecrets.asks` stream. */
  agentSecrets?: Pick<AgentSecrets, 'follow'>
  /** The projects that this server keeps, for `projects.changed`. */
  projects?: Pick<StudioProjectsDomain, 'list' | 'onChanged'>
  /** What chats' agents saved under a name: the `artifacts.list` stream. */
  artifacts?: Pick<Artifacts, 'follow'>
  /** Studio's events, as extensions' surfaces hear them: the `extension.studioEvents` stream. */
  extensionEvents?: ExtensionEvents
  /** The terminals on this machine: the `terminal.*` streams. */
  terminals?: StudioTerminals
  /** Who may reach the agents from this machine: the `localApps.changed` stream. */
  access?: StudioAccessDomain
  /** The web listener's paired browsers: the `webDevices.changed` stream. */
  webDevices?: () => StudioWebDevicesDomain | null
  /** A web tab's previews: the `webPreviews.changed` stream. */
  webTab?: () => StudioWebTabDomain | null
  /** The tailnet listener and the machines this one drives: the `tailnet.changed` and `mesh.changed` streams. */
  tailnet?: StudioTailnetDomain
  /** The CLIs on this machine: the `cliRuntimes.*` and `cliVersions.changed` streams. */
  runtimes?: CliRuntimes
  /** The launch settings and the CLIs' catalogs: the `launchSettings.changed` and `cliModels.changed` streams. */
  agentSettings?: StudioAgentSettings
  /** What the Studio keeps beside its chats: the `usageLimits.changed` and `usageLimitResumes.changed` streams. */
  chatStores?: StudioChatStores
  agentSkills?: StudioAgentSkills
  /** The home machine: the `homeMachine.changed` and `homeMachine.replaced` streams. */
  homeMachine?: Pick<HomeMachineService, 'onChanged' | 'onReplaced'>
  /** Which setup the agents here read: the `agentSync.setupChanged` stream. */
  agentSetupMode?: Pick<AgentSetupModeService, 'onChanged'>
  /** The shared list of places: the `places.changed` stream. */
  sharedPlaces?: Pick<SharedPlacesService, 'onChanged'>
  /** The scheduled agents: the `schedules.changed` stream. */
  schedules?: StudioSchedulesDomain
  /** The person's long-lived agents, for `residents.changed`. */
  residents?: Pick<StudioResidents, 'snapshot' | 'onChanged'>
  /** Those agents' browser, for `computer.changed` and `computer.frames`. */
  residentComputer?: Pick<StudioResidentComputer, 'followView' | 'followFrames'>
  /** The delay a client that fell behind is told to wait; it should grow with repeated resyncs. */
  resyncRetryAfterMs?: (clientId: string) => number
  audit?: (entry: StudioAuditEntry) => void
  helloTimeoutMs?: number
  log?: (message: string) => void
}

export type StudioRpcConnectionOptions = StudioRpcStreamSources & {
  socket: Duplex
  connectionId: string
  authenticator: StudioAuthenticator
  router: StudioRpcRouter
  /** One of Studio's own windows, admitted by a ticket main minted for it. Default false. */
  ownWindow?: boolean
  /**
   * Whether the client is shown what Studio's own view is shown, decided from
   * the grant it says hello with, in place of `ownWindow`: a paired device
   * that is the owner's own. When the answer changes with the grant, the
   * client is sent `bye resync_required` and comes back as what it now is.
   */
  ownViewFor?: (grant: StudioGrant) => boolean
  /**
   * A paired device's: whatever its grant, it offers none of the shell's
   * reserved toolsets, because they are this machine's screen and not its.
   */
  pairedDevice?: boolean
  /** The desktop's own shell, over a port main holds: it may offer the built-in toolsets. Default false. */
  shell?: boolean
  /** Audit its mutations even when it is Studio's own view (an owner's web tab). */
  audited?: boolean
  /** A browser's connection, an owner's tab included: never one of Studio's own windows. */
  browser?: boolean
  /** Shared with the client's other connections: a paired device's, across its sockets and tool streams. */
  workBudget?: StudioWorkBudget
  /** The window this connection is one of Studio's own for, as main names it. */
  windowKey?: string
  /** The welcome's server-wide members: who this Studio is and what it serves. */
  welcome: () => Omit<StudioWelcomeFrame, 't' | 'grant' | 'pairing'>
  onClosed(connection: StudioRpcConnection): void
  /** Whether one more connection for this client is allowed, asked once it has authenticated. */
  admitClient?: (clientId: string) => boolean
}

type LiveEntry = {
  kind: 'live'
  frame: StudioServerFrame
  /** The frame as encoded when queued; dropped when a later delta extends it in place. */
  json?: string
  bytes: number
  sub?: string
  delta?: { key: string; event: ConversationEvent }
  partialToolUseId?: string
  /** A terminal's `data` push: the next one for the same subscription joins it while it waits. */
  terminalData?: TerminalData
  /**
   * Asked again as it is about to be written: false drops it. For a payload
   * whose authority can lapse while it waits behind a slow reader (an
   * extension's Studio event, held to its approval and this grant).
   */
  admit?: () => boolean
}
// `end`: a replay's, called once when its fence goes out or it is done or dropped.
type BulkEntry = {
  kind: 'bulk'
  lines: Iterator<string>
  bytes: number
  started: boolean
  sub?: string
  end?: () => void
}

type Subscription = {
  id: string
  topic: StudioTopic
  /** The conversation followed; null for a push topic, which follows none. */
  key: ConversationKey | null
  /** Frames of the join, until its fence; null once the replay is queued. */
  replay: ConversationServerFrame[] | null
  /** Ends what feeds it; null while that is being set up. */
  dispose: (() => void) | null
}

/** What feeds a push topic: given where to deliver, it returns what stops it. Nothing where this Studio does not serve it. */
type Listen<T extends StudioPushTopic> =
  ((deliver: (payload: StudioTopicPayload<T>) => void) => () => void) | null | undefined

/** The push topics that take more than a listener to open; every other one is a feed. */
type StreamTopic =
  | StudioFollowedTopic
  | 'files.watchPath'
  | 'git.checkoutChanged'
  | 'skillSources.updated'
  | 'extension.studioEvents'
  | 'terminal.output'
  | 'surfaces.panel'
  | 'agentSurfaces.surface'
  | 'agentSecrets.asks'
  | 'artifacts.list'
type FeedTopic = Exclude<StudioPushTopic, StreamTopic>
type PushTable<Entry> = Readonly<Record<StudioPushTopic, Entry>>

type TerminalData = Extract<TerminalOutputEvent, { type: 'data' }>

/**
 * Whether one piece of a terminal's output can join the piece before it as a
 * single push: it begins where that one ends, or neither says where it sits.
 * Two answers to a pane that was shown again twice begin at the same place,
 * and joined they could not say so: the pane, which leaves out what it already
 * holds by each push's position, would paint the output twice.
 */
function followsOn(before: TerminalData, next: TerminalData): boolean {
  if (!before.at || !next.at) return !before.at && !next.at
  return before.at.stream === next.at.stream && before.at.offset === next.at.from
}

export function createStudioRpcConnection(options: StudioRpcConnectionOptions): StudioRpcConnection {
  const { socket, authenticator, router, backend } = options
  // Settled at hello when it is the grant's to say (`ownViewFor`), before any request is read.
  let ownWindow = options.ownWindow === true
  let maxReads = 0
  let maxCommands = 0
  const settleView = (own: boolean): void => {
    ownWindow = own
    context.ownWindow = own
    maxReads = own ? OWN_WINDOW_MAX_IN_FLIGHT : MAX_IN_FLIGHT_READS
    maxCommands = own ? OWN_WINDOW_MAX_IN_FLIGHT : MAX_IN_FLIGHT_COMMANDS
  }
  // What a client is shown of an event; a window of Studio's own is shown it as IPC shows it.
  const redact = <T>(value: T): T => (ownWindow ? value : backend.redact(value))
  const context: StudioRequestContext = {
    connectionId: options.connectionId,
    slot: nextSlot++,
    ownWindow,
    audited: options.audited,
    browser: options.browser,
    windowKey: options.windowKey,
    shell: options.shell,
  }
  settleView(ownWindow)
  // `incompatible`: authenticated, but the client's protocol window does not
  // meet this Studio's; only the update methods are served (`update.ts`).
  let state: 'hello' | 'open' | 'incompatible' | 'closed' = 'hello'
  let clientId: string | null = null
  let clientName = ''
  // The client's process run, the same across its reconnects; none for a client that names none.
  let clientRun: string | undefined
  let frameSequence = 0
  const pending: Array<LiveEntry | BulkEntry> = []
  let liveFrames = 0
  let liveBytes = 0
  let bulkBytes = 0
  const bulkWaiters: Array<{ bytes: number; resolve: () => void }> = []
  let writing = false
  let readsInFlight = 0
  let commandsInFlight = 0
  const subscriptions = new Map<string, Subscription>()
  // Replays queued or being written per subscription: a reset snapshot after the join can
  // queue a second behind the first, and the first ending must not end both.
  const replaying = new Map<string, number>()
  const releases: Array<() => void> = []
  let helloTimer: ReturnType<typeof setTimeout> | undefined
  // Whether this connection is one end of the client tools registry.
  let toolsAttached = false

  const nextFrameId = () => `${options.connectionId}:${++frameSequence}`
  // Read through a call, so a check after an await is not narrowed away.
  const closed = () => state === 'closed'

  const connection: StudioRpcConnection = {
    connectionId: options.connectionId,
    clientId: () => clientId,
    bye: (code, message, retryAfterMs) => bye(code, message, retryAfterMs),
    isClosed: closed,
  }

  // ── Closing ───────────────────────────────────────────────────────────────

  function shutdown(): void {
    if (state === 'closed') return
    state = 'closed'
    clearTimeout(helloTimer)
    if (toolsAttached) options.tools?.detach(options.connectionId)
    pending.length = 0
    liveFrames = liveBytes = bulkBytes = 0
    for (const waiter of bulkWaiters.splice(0)) waiter.resolve()
    for (const subscription of subscriptions.values()) subscription.dispose?.()
    subscriptions.clear()
    replaying.clear()
    for (const release of releases.splice(0)) release()
    try {
      const chat = options.chat?.()
      chat?.releaseHistorySearches(context.slot)
    } catch {
      // Nothing of this connection's is left to end.
    }
    options.router.connectionClosed(options.connectionId, context.slot)
    options.onClosed(connection)
  }

  function bye(
    code: StudioByeCode,
    message: string,
    retryAfterMs?: number,
    window?: { protocolVersion: number; minProtocolVersion: number },
  ): void {
    if (state === 'closed') return
    // Written ahead of anything still queued: what is queued is exactly what
    // a revoked or fallen-behind client should no longer be sent.
    if (!socket.destroyed) {
      try {
        socket.write(
          `${JSON.stringify({ t: 'bye', code, message, ...(retryAfterMs === undefined ? {} : { retryAfterMs }), ...window })}\n`,
        )
        socket.end()
      } catch {
        /* The peer already left. */
      }
      // A client that never reads its end must not hold the socket open.
      setTimeout(() => socket.destroy(), BYE_GRACE_MS).unref?.()
    }
    shutdown()
  }

  function resync(): void {
    const retryAfterMs = clientId ? (options.resyncRetryAfterMs?.(clientId) ?? 1_000) : 1_000
    bye('resync_required', copy.server.rpc.studioRpcConnection.thisAppFellTooFar, retryAfterMs)
  }

  // ── Writing ───────────────────────────────────────────────────────────────

  /**
   * Write one line: `true` when the stream took it at once, else a promise
   * that settles once it drains. A frame the stream takes at once is gone
   * before the next is queued, so nothing merges unless the reader is behind.
   */
  function writeLine(line: string): true | Promise<void> {
    if (state === 'closed' || socket.destroyed) return true
    if (socket.write(`${line}\n`)) return true
    return new Promise((resolve) => {
      const done = () => {
        socket.off('drain', done)
        socket.off('close', done)
        resolve()
      }
      socket.on('drain', done)
      socket.on('close', done)
    })
  }

  function releaseBulkWaiters(): void {
    while (bulkWaiters.length && (bulkBytes === 0 || bulkBytes + bulkWaiters[0].bytes <= MAX_BULK_BYTES))
      bulkWaiters.shift()!.resolve()
  }

  async function drain(): Promise<void> {
    if (writing) return
    writing = true
    try {
      while (!closed() && pending.length) {
        const entry = pending[0]
        if (entry.kind === 'live') {
          pending.shift()
          liveFrames--
          liveBytes -= entry.bytes
          // Its authority may have lapsed while it waited: then it never goes out.
          if (entry.admit && !entry.admit()) continue
          // A logical frame's chunks go out back to back, with nothing between.
          for (const line of studioWireFrames(entry.json ?? JSON.stringify(entry.frame), nextFrameId())) {
            if (closed()) break
            const written = writeLine(line)
            if (written !== true) await written
          }
          continue
        }
        entry.started = true
        const next = entry.lines.next()
        if (next.done) {
          pending.shift()
          bulkBytes -= entry.bytes
          entry.end?.()
          releaseBulkWaiters()
          continue
        }
        // A replay yields after every line, taken or not, so a large one never
        // holds the process; live frames queued meanwhile wait behind it.
        await writeLine(next.value)
      }
    } finally {
      writing = false
    }
  }

  function extend(into: LiveEntry & { delta: object }, event: ConversationEvent): void {
    const text = String(event.payload!.text)
    const merged = into.delta.event
    merged.payload = { ...merged.payload, text: String(merged.payload!.text) + text }
    merged.seq = event.seq
    into.json = undefined
    const grown = Buffer.byteLength(JSON.stringify(text)) - 2
    into.bytes += grown
    liveBytes += grown
  }

  function removeLive(entry: LiveEntry): void {
    const index = pending.indexOf(entry)
    if (index < 0) return
    pending.splice(index, 1)
    liveFrames--
    liveBytes -= entry.bytes
  }

  /** Queue one live frame, merging it into what already waits where it can. */
  function enqueueLive(frame: StudioServerFrame, sub?: string, encoded?: string, admit?: () => boolean): void {
    if (state === 'closed') return
    const event = frame.t === 'frame' && frame.frame.type === 'event' ? (frame.frame.event as ConversationEvent) : null
    const key = event ? conversationDeltaKey(event) : null
    const tail = pending.at(-1)
    const behindReplay = sub !== undefined && (replaying.get(sub) ?? 0) > 0
    const byteBound = behindReplay ? MAX_LIVE_BYTES_BEHIND_REPLAY : MAX_LIVE_BYTES
    if (
      key &&
      event &&
      tail?.kind === 'live' &&
      tail.delta?.key === key &&
      tail.sub === sub &&
      tail.bytes + Buffer.byteLength(String(event.payload!.text)) <= CONVERSATION_WIRE_EVENT_BYTES
    ) {
      // Only an unsent frame is ever in the queue, so this merges only while
      // the reader is behind. The merged delta keeps its first id and takes
      // the last sequence, which is how a stored run reads back too; it stops
      // growing at one event's bound, and the next delta starts another.
      extend(tail as LiveEntry & { delta: object }, event)
      if (liveBytes > byteBound) resync()
      return
    }
    const toolUseId =
      event?.type === 'tool_output' && typeof event.payload?.toolUseId === 'string' ? event.payload.toolUseId : null
    if (toolUseId)
      for (const queued of pending.filter(
        (entry): entry is LiveEntry =>
          entry.kind === 'live' && entry.sub === sub && entry.partialToolUseId === toolUseId,
      ))
        removeLive(queued)
    const json = encoded ?? JSON.stringify(frame)
    const bytes = Buffer.byteLength(json)
    if ((!behindReplay && liveFrames >= MAX_LIVE_FRAMES) || liveBytes + bytes > byteBound) {
      resync()
      return
    }
    pending.push({
      kind: 'live',
      frame,
      json,
      bytes,
      ...(sub === undefined ? {} : { sub }),
      // The merge edits the event in place, so it holds its own copy.
      ...(key && event
        ? { delta: { key, event: (frame as { frame: { event: ConversationEvent } }).frame.event } }
        : {}),
      ...(toolUseId && event?.payload?.partial === true ? { partialToolUseId: toolUseId } : {}),
      ...(admit ? { admit } : {}),
    })
    liveFrames++
    liveBytes += bytes
    void drain()
  }

  function enqueueBulk(lines: Iterator<string>, bytes: number, sub?: string, end?: () => void): void {
    if (state === 'closed') return
    pending.push({
      kind: 'bulk',
      lines,
      bytes,
      started: false,
      ...(sub === undefined ? {} : { sub }),
      ...(end ? { end } : {}),
    })
    bulkBytes += bytes
    void drain()
  }

  /** A request's answer: small ones queue live, large ones wait for bulk room, one too large is refused. */
  async function respond(id: string, answer: StudioRpcAnswer): Promise<void> {
    if (state === 'closed') return
    const frame: StudioServerFrame = answer.ok
      ? { t: 'res', id, ok: true, result: answer.result }
      : { t: 'res', id, ok: false, error: answer.error }
    const json = JSON.stringify(frame)
    const bytes = Buffer.byteLength(json)
    if (bytes > MAX_LOGICAL_FRAME_BYTES) {
      refuseRequest(id, {
        code: 'too_large',
        message: copy.server.rpc.studioRpcConnection.theAnswerIsOverThe(MAX_LOGICAL_FRAME_BYTES / (1024 * 1024)),
      })
      return
    }
    if (bytes <= STUDIO_MAX_FRAME_BYTES) {
      enqueueLive(frame, undefined, json)
      return
    }
    if (bulkBytes > 0 && bulkBytes + bytes > MAX_BULK_BYTES)
      await new Promise<void>((resolve) => bulkWaiters.push({ bytes, resolve }))
    enqueueBulk(studioWireFrames(json, nextFrameId())[Symbol.iterator](), bytes)
  }

  function refuseRequest(id: string, error: StudioErrorBody): void {
    enqueueLive({ t: 'res', id, ok: false, error })
  }

  function subscriptionFailed(
    id: string,
    code: string,
    message: string,
    retryAfterMs?: number,
    errorId?: string,
  ): void {
    enqueueLive({
      t: 'subFailed',
      sub: id,
      code,
      message,
      retryable: retryAfterMs !== undefined,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      ...(errorId === undefined ? {} : { errorId }),
    })
  }

  // ── Streams ───────────────────────────────────────────────────────────────

  /** An event as this client is shown it: redacted, and its own sends under the ids it chose. */
  function shown(grant: StudioGrant, event: ConversationEvent): ConversationEvent {
    return studioClientEvent(grant, redact(event))
  }

  /** Whether a stream is still the client's: what comes for one that it dropped goes nowhere. */
  const holds = (subscription: Subscription): boolean =>
    state !== 'closed' && subscriptions.get(subscription.id) === subscription

  /** Count a replay in flight for a subscription; what it returns ends it, once. */
  function beginReplay(subscription: Subscription): () => void {
    const { id } = subscription
    replaying.set(id, (replaying.get(id) ?? 0) + 1)
    let ended = false
    return () => {
      if (ended) return
      ended = true
      // A dropped subscription's count went with it; its id may be another's now.
      if (subscriptions.get(id) !== subscription) return
      const left = (replaying.get(id) ?? 1) - 1
      if (left > 0) replaying.set(id, left)
      else replaying.delete(id)
    }
  }

  /** Everything a join produced, queued as one paced unit ahead of the live events that follow it. */
  function sendReplay(frames: ConversationServerFrame[], subscription: Subscription, grant: StudioGrant): void {
    const sub = subscription.id
    // A replay stops at the next whole frame once its subscription is gone:
    // the rest of a snapshot, or its fence, would hand the client a cursor for
    // a stream it no longer holds.
    const current = () => holds(subscription)
    const envelope = (json: string) => `{"t":"frame","sub":${JSON.stringify(sub)},"frame":${json}}`
    function* wire(json: string): Generator<string> {
      yield* studioWireFrames(envelope(json), nextFrameId())
    }
    let bytes = 0
    const producers: Array<() => Iterable<string>> = []
    for (const source of frames) {
      if (source.type === 'snapshot') {
        // Redacted a part at a time as the writer reaches it, never whole: a
        // snapshot can run to tens of megabytes.
        const parts = conversationSnapshotParts(source as ConversationSnapshotFrame, (part) => ({
          ...part,
          page: { ...part.page, events: part.page.events.map((event) => shown(grant, event)) },
        }))
        bytes += parts.bytes
        producers.push(() => parts.frames(wire, current))
      } else {
        const json = JSON.stringify(
          source.type === 'event'
            ? { ...source, event: shown(grant, projectConversationEvent(source.event as ConversationEvent)) }
            : source,
        )
        bytes += Buffer.byteLength(json)
        producers.push(() => wire(json))
      }
    }
    const end = beginReplay(subscription)
    enqueueBulk(
      (function* () {
        for (const [index, produce] of producers.entries()) {
          if (!current()) return
          // The fence is the replay's last frame. Once it is on its way the
          // client holds a newer cursor, so live frames behind it count against
          // the usual bound again.
          if (index === producers.length - 1) end()
          yield* produce()
        }
      })(),
      bytes,
      sub,
      end,
    )
  }

  function dropSubscription(subscription: Subscription): void {
    if (subscriptions.get(subscription.id) !== subscription) return
    subscriptions.delete(subscription.id)
    subscription.dispose?.()
    replaying.delete(subscription.id)
    // What it left waiting to be sent is for a stream the client no longer holds.
    for (const entry of [...pending]) {
      if (entry.sub !== subscription.id) continue
      if (entry.kind === 'live') removeLive(entry)
      else if (!entry.started) {
        pending.splice(pending.indexOf(entry), 1)
        bulkBytes -= entry.bytes
      }
    }
    releaseBulkWaiters()
  }

  function onFollowFrame(subscription: Subscription, source: ConversationSessionFrame): void {
    if (!holds(subscription)) return
    const grant = grantReaching(subscription.topic)
    if (!grant) return
    if (source.type === 'error') {
      // The join could not read the log. Retryable: a log being written by a
      // turn that is starting is readable a moment later.
      dropSubscription(subscription)
      // The runtime's words can name paths and processes: a client is told in
      // stable ones with an id the log keeps them under. Studio's own window
      // reads them as its IPC gives them.
      if (ownWindow) subscriptionFailed(subscription.id, 'unavailable', source.message, SUBSCRIBE_RETRY_MS)
      else {
        const errorId = studioErrorId()
        options.log?.(`BuildDog RPC conversation.session failed [${errorId}]: ${source.message}`)
        subscriptionFailed(
          subscription.id,
          'unavailable',
          copy.server.rpc.studioRpcConnection.buildDogCouldNotReadThis,
          SUBSCRIBE_RETRY_MS,
          errorId,
        )
      }
      return
    }
    // Every snapshot and fence names its conversation, as on the tailnet.
    if (!subscription.key) return
    const key = chatOf(subscription.key)
    const frame: ConversationServerFrame =
      source.type === 'snapshot' || source.type === 'synchronized' ? { ...source, key } : source
    // A reset snapshot after the join (the runtime catching up once the
    // chat's server is back) is a join again: collected with its fence and
    // sent as a paced replay, in parts, as the first one was.
    if (!subscription.replay && frame.type === 'snapshot') subscription.replay = []
    if (subscription.replay) {
      subscription.replay.push(frame)
      if (frame.type === 'synchronized') {
        const frames = subscription.replay
        subscription.replay = null
        sendReplay(frames, subscription, grant)
      }
      return
    }
    if (frame.type === 'event') {
      const projected = projectConversationEvent(frame.event as ConversationEvent)
      const event = shown(grant, projected)
      // A copy the queue may extend in place without touching the runtime's
      // own, or the projection every subscriber shares.
      const owned =
        event === projected ? { ...event, ...(event.payload ? { payload: { ...event.payload } } : {}) } : event
      enqueueLive({ t: 'frame', sub: subscription.id, frame: { type: 'event', event: owned } }, subscription.id)
      return
    }
    enqueueLive({ t: 'frame', sub: subscription.id, frame }, subscription.id)
  }

  function subscribe(frame: StudioSubscribeFrame, grant: StudioGrant): void {
    if (!isStudioTopic(frame.topic)) {
      subscriptionFailed(frame.id, 'unknown_topic', copy.server.rpc.studioRpcConnection.noTopic(frame.topic))
      return
    }
    if (subscriptions.has(frame.id)) {
      subscriptionFailed(
        frame.id,
        'duplicate_subscription',
        copy.server.rpc.studioRpcConnection.thatSubscriptionIdIsAlready,
      )
      return
    }
    if (subscriptions.size >= MAX_SUBSCRIPTIONS) {
      subscriptionFailed(frame.id, 'busy', copy.server.rpc.studioRpcConnection.tooManyStreamsAreOpen, BUSY_RETRY_MS)
      return
    }
    const spec = STUDIO_TOPICS[frame.topic]
    const decision = authorizeStudioTopic(grant, frame.topic)
    if (decision.ok && refusedOutsideWindow(spec, options)) {
      subscriptionFailed(frame.id, 'owner_required', WINDOW_ONLY)
      return
    }
    if (!decision.ok) {
      if (decision.reason === 'permission_required')
        subscriptionFailed(
          frame.id,
          'scope_required',
          copy.server.rpc.studioRpcConnection.thisAppsGrantDoesNot(studioRefusedGrantName(spec, decision.permission)),
        )
      else subscriptionFailed(frame.id, 'owner_required', copy.server.rpc.studioRpcConnection.thisStreamIsServedTo)
      return
    }
    if (frame.topic !== 'conversation.session') {
      subscribePush(frame.id, frame.topic, frame.params)
      return
    }
    const parsed = parseStudioTopicParams('conversation.session', frame.params)
    if (!parsed.ok) {
      subscriptionFailed(frame.id, parsed.code, parsed.message)
      return
    }
    const key = chatNamed(frame.id, parsed.params.key, grant)
    if (!key) return
    const { turnLimit } = parsed.params
    const subscription = open(frame.id, frame.topic, key)
    const handle = backend.follow(
      key,
      {
        ...(frame.cursor ? { afterSeq: frame.cursor.afterSeq, generation: frame.cursor.generation } : {}),
        ...(turnLimit === undefined ? {} : { turnLimit }),
      },
      (source) => onFollowFrame(subscription, source),
    )
    attach(subscription, () => handle.dispose())
    void handle.ready.catch(() => undefined)
  }

  /** A topic with no cursor: each payload is sent as it comes, and nothing is replayed. */
  function subscribePush<T extends StudioPushTopic>(id: string, topic: T, raw: unknown): void {
    const parsed = parseStudioTopicParams(topic, raw)
    if (!parsed.ok) {
      subscriptionFailed(id, parsed.code, parsed.message)
      return
    }
    if (topic in streams) (streams as PushTable<(id: string, params: unknown) => void>)[topic](id, parsed.params)
    else subscribeFeed(id, topic, (feeds as PushTable<(params: unknown) => Listen<T>>)[topic](parsed.params))
  }

  /** One push, its payload checked against its topic's. */
  function push<T extends StudioPushTopic>(
    _topic: T,
    id: string,
    payload: StudioTopicPayload<T>,
    admit?: () => boolean,
  ): void {
    enqueueLive({ t: 'push', sub: id, payload }, id, undefined, admit)
  }

  /** Hold a stream for the client. One that follows a conversation starts with its join. */
  function open(id: string, topic: StudioTopic, key: ConversationKey | null = null): Subscription {
    const subscription: Subscription = { id, topic, key, replay: key ? [] : null, dispose: null }
    subscriptions.set(id, subscription)
    return subscription
  }

  /** What ends a stream, called at once for one that was dropped while it was being set up. */
  function attach(subscription: Subscription, dispose: () => void): void {
    if (holds(subscription)) subscription.dispose = dispose
    else dispose()
  }

  /** A stream whose source would not open it. */
  function refuseStream(subscription: Subscription, code: string, message: string, retryAfterMs?: number): void {
    if (!holds(subscription)) return
    subscriptions.delete(subscription.id)
    subscriptionFailed(subscription.id, code, message, retryAfterMs)
  }

  function refuseUnserved(id: string, topic: StudioTopic): void {
    subscriptionFailed(id, 'unavailable', notServed(topic))
  }

  /**
   * The conversation a topic names, or null once the client is told why there
   * is none. An owner names the folder a chat in a run worktree is kept in;
   * anyone else's key is resolved by its workspace, as on the tailnet.
   */
  function chatNamed(id: string, named: StudioConversationKey, grant: StudioGrant): ConversationKey | null {
    const { workspaceRoot, workspaceId, agentId } = named
    if (workspaceRoot !== undefined) {
      if (grant.owner) return { workspaceRoot, workspaceId, agentId }
      subscriptionFailed(id, 'owner_required', copy.server.rpc.studioRpcConnection.onlyBuildDogsOwnConnectionsMay)
      return null
    }
    return resolved(id, named)
  }

  /** The conversation this Studio keeps under a chat's id, wherever its folder is, or null once the client is told of none. */
  function resolved(id: string, { workspaceId, agentId }: StudioChatRef): ConversationKey | null {
    const key = backend.resolveKey(workspaceId, agentId)
    if (!key)
      subscriptionFailed(
        id,
        'not_found',
        copy.server.rpc.studioRpcConnection.noConversationInWorkspaceHere(agentId, workspaceId),
      )
    return key
  }

  const chatOf = ({ workspaceId, agentId }: StudioChatRef): StudioChatRef => ({ workspaceId, agentId })

  /**
   * One chat's held, scheduled, usage, sub-agent or changes state, as the
   * tailnet lane's watches tell it: what stands now, then each change, each
   * push the lane's own frame of that kind, whole.
   */
  function followed<T extends StudioFollowedTopic, Said>(
    topic: T,
    watch: ((chat: StudioChatRef, listener: (said: Said) => void) => () => void) | undefined,
    frame: (said: Said, key: StudioChatRef) => StudioTopicPayload<T>,
  ): (id: string, params: { key: StudioConversationKey }) => void {
    return (id, params) => {
      if (!watch) return refuseUnserved(id, topic)
      const grant = liveGrant()
      const known = grant && chatNamed(id, params.key, grant)
      if (!known) return
      const chat = chatOf(known)
      subscribeFeed(id, topic, (deliver) => watch(chat, (said) => deliver(redact(frame(said, chat)))))
    }
  }

  /** A stream that opens in its own time: a folder's or a checkout's, held to what the grant may name when it opens. */
  function subscribeOpening<T extends StudioPushTopic>(
    id: string,
    topic: T,
    start: (
      asking: { grant: StudioGrant; context: StudioRequestContext },
      deliver: (payload: StudioTopicPayload<T>) => void,
    ) => Promise<{ ok: true; dispose(): void } | { ok: false; code?: string; message: string }>,
    failed: string,
  ): void {
    const grant = liveGrant()
    if (!grant) return
    const subscription = open(id, topic)
    void start({ grant, context }, (payload) => {
      if (holds(subscription) && grantReaching(topic)) push(topic, id, payload)
    }).then(
      (opened) => {
        if (opened.ok) attach(subscription, () => opened.dispose())
        else refuseStream(subscription, opened.code ?? 'not_found', opened.message)
      },
      () => refuseStream(subscription, 'unavailable', failed, SUBSCRIBE_RETRY_MS),
    )
  }

  /**
   * One of Studio's events for one extension's surfaces: admitted as that
   * extension (its approval holds the event's permission) and as this
   * connection (its grant holds what the event tells), when it subscribes, at
   * each event and again as each is written, so a narrowed approval or grant
   * stops it at once, queued events included.
   */
  function subscribeStudioEvents(id: string, params: StudioTopicParams<'extension.studioEvents'>): void {
    const events = options.extensionEvents
    if (!events) return refuseUnserved(id, 'extension.studioEvents')
    const { moduleId, event } = params
    if (!isExtensionEventName(event)) {
      subscriptionFailed(id, 'invalid_params', copy.server.rpc.studioRpcConnection.isNotOneOfBuildDogs(event))
      return
    }
    const admitted = (): { ok: true } | { ok: false; code: string; message: string } | null => {
      const grant = grantReaching('extension.studioEvents')
      return grant && events.admit(moduleId, event, invokerOfGrant(grant))
    }
    const first = admitted()
    if (first && !first.ok) {
      subscriptionFailed(id, first.code, first.message)
      return
    }
    const subscription = open(id, 'extension.studioEvents')
    // Asked when the event happens and again as it is written, so one queued
    // behind a slow reader is dropped when the approval or grant lapsed meanwhile.
    const stillAdmitted = () => holds(subscription) && admitted()?.ok === true
    // The standing state first (each workspace as it is, for `workspace.changed`),
    // so a new surface, or one back after a reconnect, never starts out stale;
    // then each change, in order behind it.
    for (const payload of events.current(event)) push('extension.studioEvents', id, { event, payload }, stillAdmitted)
    const stop = events.listen(
      event,
      (payload) => {
        if (!stillAdmitted()) return
        push('extension.studioEvents', id, { event, payload }, stillAdmitted)
      },
      moduleId,
    )
    attach(subscription, stop)
  }

  /**
   * A push topic fed by a domain's listener: each payload goes out while the
   * grant as it stands still reaches the topic, and a narrowed or revoked
   * grant ends it. Never replayed: a client asks for what it shows after it
   * subscribes.
   */
  function subscribeFeed<T extends StudioPushTopic>(
    id: string,
    topic: T,
    listen: Listen<T>,
    /**
     * What this client is shown of a payload, decided with its grant at the
     * moment it goes out. Payloads still go out in the order they came.
     */
    shownTo?: (
      payload: StudioTopicPayload<T>,
      asking: { grant: StudioGrant; context: StudioRequestContext },
    ) => Promise<StudioTopicPayload<T>>,
  ): void {
    if (!listen) return refuseUnserved(id, topic)
    const subscription = open(id, topic)
    let queue: Promise<void> = Promise.resolve()
    const stop = listen((payload) => {
      const grant = holds(subscription) ? grantReaching(topic) : null
      if (!grant) return
      if (!shownTo) {
        push(topic, id, payload)
        return
      }
      queue = queue
        .then(() => shownTo(payload, { grant, context }))
        .then(
          (shown) => {
            if (holds(subscription) && grantReaching(topic)) push(topic, id, shown)
          },
          // A payload this client could not be shown safely is not shown at all.
          () => undefined,
        )
    })
    attach(subscription, stop)
  }

  /**
   * One surface panel of an extension, drawn while subscribed (surface-hub.ts).
   * Who views it is read from the grant as it stands each time the panel
   * subscribes a viewer for it, and each push is held to the grant too. What
   * waits behind a slow reader is the hub's to judge: past its bound, or past
   * half of what the connection holds, it drops that and has the panel send a
   * fresh snapshot.
   */
  function subscribeSurfacePanel(id: string, params: StudioTopicParams<'surfaces.panel'>): void {
    const surfaces = options.modules?.surfaces() ?? null
    if (!surfaces) return refuseUnserved(id, 'surfaces.panel')
    const subscription = open(id, 'surfaces.panel')
    const opened = surfaces.open({
      connectionId: options.connectionId,
      params,
      invokers: () => {
        const grant = holds(subscription) ? liveGrant() : null
        return grant
          ? { surface: surfaceInvokerOfGrant(grant), extension: extensionInvokerOfGrant(grant, context) }
          : null
      },
      push: (payload) => {
        if (holds(subscription) && grantReaching('surfaces.panel')) push('surfaces.panel', id, payload)
      },
      // This subscription's own, and the connection's for every topic: past the connection's bounds the
      // client would resync everything that it follows, so the hub swaps a panel's viewer well before them.
      backlog: () => {
        let frames = 0
        for (const entry of pending) if (entry.kind === 'live' && entry.sub === id) frames += 1
        return {
          frames,
          bytes: queuedBytes(id),
          connection: { frames: liveFrames, bytes: liveBytes, maxFrames: MAX_LIVE_FRAMES, maxBytes: MAX_LIVE_BYTES },
        }
      },
      dropBacklog: () => {
        for (const entry of [...pending]) if (entry.kind === 'live' && entry.sub === id) removeLive(entry)
      },
    })
    if (opened.ok) attach(subscription, opened.close)
    else refuseStream(subscription, opened.code, opened.message)
  }

  /**
   * One surface that a chat's agent drew (agent-surfaces.ts), drawn while
   * subscribed. Who presses is read from the grant as it stands at each press,
   * and each push is held to the grant too.
   */
  function subscribeAgentSurface(id: string, params: StudioTopicParams<'agentSurfaces.surface'>): void {
    const surfaces = options.agentSurfaces
    if (!surfaces) return refuseUnserved(id, 'agentSurfaces.surface')
    const chat = resolved(id, params.key)
    if (!chat) return
    const subscription = open(id, 'agentSurfaces.surface')
    const opened = surfaces.open({
      connectionId: options.connectionId,
      chat: chatOf(chat),
      surfaceId: params.surfaceId,
      invoker: () => {
        const grant = holds(subscription) ? liveGrant() : null
        return grant ? agentSurfaceInvokerOfGrant(grant) : null
      },
      push: (payload) => {
        if (holds(subscription) && grantReaching('agentSurfaces.surface')) push('agentSurfaces.surface', id, payload)
      },
    })
    if (opened.ok) attach(subscription, opened.close)
    else refuseStream(subscription, opened.code, opened.message)
  }

  /**
   * The grant as it stands, while it still reaches a topic. Read again before
   * anything goes out, not only when the client sends: a client that only
   * listens is held to a revoke or a narrowed grant by its next outbound frame,
   * which ends what the grant no longer reaches, even if the revoke listener
   * never reached this connection.
   */
  function grantReaching(topic: StudioTopic): StudioGrant | null {
    const grant = liveGrant()
    if (!grant || authorizeStudioTopic(grant, topic).ok) return grant
    refreshGrant()
    return null
  }

  /**
   * One session's output for the pane that subscribed. A replay (a screen in
   * full: up to a couple of megabytes, and an escape-heavy one grows six-fold
   * in JSON) is queued as a paced unit, as a conversation's join is, so a
   * window showing several terminals at once is never taken for a reader that
   * stopped. What was queued for the pane before it is dropped: the replay
   * holds it. Output waiting behind a slow reader joins the push it follows on from,
   * and past `MAX_TERMINAL_QUEUED_BYTES` it is dropped and the pane repainted.
   */
  function subscribeTerminalOutput(id: string, params: StudioTopicParams<'terminal.output'>): void {
    const terminals = options.terminals
    if (!terminals) return refuseUnserved(id, 'terminal.output')
    const subscription = open(id, 'terminal.output')
    const current = () => holds(subscription)
    let follow: StudioTerminalFollow | null = null
    let repainting = false
    const follower = { connectionId: options.connectionId, run: clientRun }
    follow = terminals.follow(follower, params.sessionId, (event) => {
      if (!current() || !grantReaching('terminal.output')) return
      if (event.type === 'replay') {
        repainting = false
        dropQueued(id)
        const json = JSON.stringify({ t: 'push', sub: id, payload: event })
        const end = beginReplay(subscription)
        enqueueBulk(
          (function* () {
            for (const line of studioWireFrames(json, nextFrameId())) {
              if (!current()) return
              yield line
            }
            end()
          })(),
          Buffer.byteLength(json),
          id,
          end,
        )
        return
      }
      if (repainting) return
      if (event.type === 'data') {
        const tail = pending.at(-1)
        if (tail?.kind === 'live' && tail.sub === id && tail.terminalData && followsOn(tail.terminalData, event)) {
          const grown = Buffer.byteLength(JSON.stringify(event.data)) - 2
          if (queuedBytes(id) + grown > MAX_TERMINAL_QUEUED_BYTES) return repaint()
          const joined = tail.terminalData
          joined.data += event.data
          if (joined.at && event.at) joined.at = { ...event.at, from: joined.at.from }
          tail.json = undefined
          tail.bytes += grown
          liveBytes += grown
          if (liveBytes > ((replaying.get(id) ?? 0) > 0 ? MAX_LIVE_BYTES_BEHIND_REPLAY : MAX_LIVE_BYTES)) resync()
          return
        }
        // Its own copy: the merge above edits it in place.
        const payload = { ...event }
        const json = JSON.stringify({ t: 'push', sub: id, payload })
        if (queuedBytes(id) + Buffer.byteLength(json) > MAX_TERMINAL_QUEUED_BYTES) return repaint()
        enqueueLive({ t: 'push', sub: id, payload }, id, json)
        const queued = pending.at(-1)
        if (queued?.kind === 'live' && queued.sub === id && queued.json === json) queued.terminalData = payload
        return
      }
      push('terminal.output', id, event)
    })
    function repaint(): void {
      repainting = true
      dropQueued(id)
      // Asked once the current frame is handled: the replay it answers with comes back through this follow.
      queueMicrotask(() => {
        if (current()) follow?.repaint()
        else repainting = false
      })
    }
    attach(subscription, () => follow?.dispose())
  }

  /** The bytes of live frames still waiting for one subscription. */
  function queuedBytes(sub: string): number {
    let bytes = 0
    for (const entry of pending) if (entry.kind === 'live' && entry.sub === sub) bytes += entry.bytes
    return bytes
  }

  /**
   * Drop the output and replays waiting for one terminal subscription that have
   * not started out: a replay behind them holds the screen they would paint.
   * An exit or an error is kept, since no replay says either.
   */
  function dropQueued(sub: string): void {
    for (const entry of [...pending]) {
      if (entry.sub !== sub) continue
      if (entry.kind === 'live') {
        if (entry.terminalData) removeLive(entry)
      } else if (!entry.started) {
        pending.splice(pending.indexOf(entry), 1)
        bulkBytes -= entry.bytes
        entry.end?.()
      }
    }
    releaseBulkWaiters()
  }

  /** A feed that says what stands now as soon as it is followed, then each change. */
  const fromNow =
    <P>(now: () => P, onChanged: (listener: (payload: P) => void) => () => void) =>
    (deliver: (payload: P) => void) => {
      deliver(now())
      return onChanged(deliver)
    }

  /** The same for what is told per browser: the whole of it, as this client is shown it, each time that it changes. */
  const asShown =
    <P>(read: (clientId: string) => P, onChanged: (listener: () => void) => () => void) =>
    (deliver: (payload: P) => void) => {
      const tell = () => {
        const grant = liveGrant()
        if (grant) deliver(read(grant.clientId))
      }
      tell()
      return onChanged(tell)
    }

  const { router: served, modules, terminals, runtimes, agentSettings, chatStores, residentComputer } = options
  const caller = { connectionId: options.connectionId }
  const watches = backend.followed ?? {}

  // The topics fed by a domain's listener, or by nothing where this Studio has no such domain.
  const feeds: { readonly [T in FeedTopic]: (params: StudioTopicParams<T>) => Listen<T> } = {
    // Every `/` command list a CLI reports, as it reports it.
    'conversation.commands': () => {
      const chat = options.chat?.()
      return chat && ((deliver) => chat.onCommandsChanged((catalog) => deliver(redact(catalog))))
    },
    // Every chat's lifecycle, as it happens, each event without its payload.
    'conversation.events': () => {
      const chat = options.chat?.()
      return chat && ((deliver) => chat.onLifecycleEvent((event) => deliver(redact(event))))
    },
    'conversations.changed': () => {
      const chat = options.chat?.()
      return chat?.onListChanged && ((deliver) => chat.onListChanged!(deliver))
    },
    'conversation.attention': () => {
      const chat = options.chat?.()
      return chat?.onAttention && ((deliver) => chat.onAttention!(deliver))
    },
    'conversation.containerSetup': ({ commandId }) => {
      const watch = backend.watchContainerSetup
      const grant = liveGrant()
      // The create's id as the router holds it for this client, so a client hears only its own creates.
      return watch && grant && ((deliver) => watch(studioRuntimeCommandId(grant, commandId), deliver))
    },
    // The client toolsets this client may see, whole, after each change; a burst of changes is one push.
    'tools.catalog': () => {
      const { tools } = options
      if (!tools) return null
      return (deliver) => {
        let queued = false
        return tools.subscribe(() => {
          if (queued) return
          queued = true
          setImmediate(() => {
            queued = false
            const grant = closed() ? null : liveGrant()
            if (grant) deliver({ toolsets: tools.catalog({ clientId: grant.clientId, owner: grant.owner }) })
          })
        })
      }
    },
    'git.changelistsChanged': () => served.git?.onChangelistsChanged,
    'github.cloneProgress': () => served.git?.onCloneProgress,
    'worktrees.poolChanged': () => served.worktrees?.onPoolChanged,
    'worktrees.installChanged': () => served.worktrees?.onInstallChanged,
    'workspaceSync.events': () => served.workspaceSync?.onEvent,
    // What moved in the pull request record, and among the linked local servers: the client asks for the lists it shows.
    'pullRequests.changed': () => {
      const { pullRequests } = options
      return pullRequests && ((deliver) => pullRequests.onChanged(deliver))
    },
    'localServers.changed': () => {
      const { localServers } = options
      return localServers && ((deliver) => localServers.onChanged(deliver))
    },
    // Carries nothing: the client lists again.
    'hosts.changed': () => {
      const { hosts } = served
      return hosts && ((deliver) => hosts.subscribe(() => deliver({})))
    },
    'environment.cliPathsChanged': () => {
      const listen = served.onCliPathsChanged
      return listen && ((deliver) => listen(() => deliver({})))
    },
    // A module's events, or every module's, as the kernel delivers them: in each module's order, never replayed.
    'extension.events': ({ moduleId }) =>
      modules &&
      ((deliver) =>
        modules.onEvent((event) => {
          if (moduleId === undefined || event.sourceModuleId === moduleId) deliver(event)
        })),
    // The bell: the rows the kernel still keeps, oldest first, then each new one. The backlog
    // and the listener in one turn: nothing raised between them is lost or heard twice.
    'extension.notifications': () =>
      modules &&
      ((deliver) => {
        for (const notification of modules.recentNotifications()) deliver(notification)
        return modules.onNotification(deliver)
      }),
    'extension.changed': () => modules && ((deliver) => modules.onChanged(() => deliver({}))),
    // A frame door's list as its worker set it: the last one at once, then each new one.
    'extension.doorNav': ({ moduleId, doorId }) =>
      modules &&
      ((deliver) => {
        deliver({ nav: modules.doorNav(moduleId, doorId) })
        return modules.onDoorNav((change) => {
          if (change.moduleId === moduleId && change.doorId === doorId) deliver({ nav: change.nav })
        })
      }),
    // Dictation's status, whole, each time that its providers or the person's choice change.
    'speech.changed': () => {
      const speech = modules?.speech()
      return speech && ((deliver) => speech.onChanged(deliver))
    },
    // Whose settings values changed; the client reads them again.
    'extension.settingsChanged': () =>
      modules && ((deliver) => modules.onSettingsChanged((moduleId) => deliver({ moduleId }))),
    // A worker's ask to run one of Studio's actions, for a call this connection made.
    'extension.commandRuns': () => (deliver) => extensionCommandRuns.listen(options.connectionId, deliver),
    // The paired apps, the listener and the mesh, whole: a window that
    // reconnects is shown them as they stand.
    'localApps.changed': () => {
      const localApps = options.access?.localApps
      return (
        localApps &&
        fromNow(
          () => localApps.status(),
          (listener) => localApps.onChanged(listener),
        )
      )
    },
    'tailnet.changed': () => {
      const { tailnet } = options
      return (
        tailnet &&
        fromNow(
          () => currentTailnet(tailnet),
          (listener) => tailnet.onChanged(listener),
        )
      )
    },
    'mesh.changed': () => {
      const { tailnet } = options
      return (
        tailnet &&
        fromNow(
          () => currentMesh(tailnet),
          (listener) => tailnet.mesh.onChanged(listener),
        )
      )
    },
    'projects.changed': () => {
      const { projects } = options
      return (
        projects &&
        fromNow(
          () => projects.list(),
          (listener) => projects.onChanged(listener),
        )
      )
    },
    'residents.changed': () => {
      const { residents } = options
      return (
        residents &&
        fromNow(
          () => residents.snapshot(),
          (listener) => residents.onChanged(listener),
        )
      )
    },
    // The web listener's status, with this client's own browser marked current, and that browser's open previews.
    'webDevices.changed': () => {
      const domain = options.webDevices?.()
      return (
        domain &&
        asShown(
          (clientId) => domain.status(clientId),
          (listener) => domain.onChanged(listener),
        )
      )
    },
    'webPreviews.changed': () => {
      const domain = options.webTab?.()
      return (
        domain &&
        asShown(
          (clientId) => domain.previews(clientId),
          (listener) => domain.onPreviewsChanged(listener),
        )
      )
    },
    // What changed among the terminals, each session as this client may see it.
    'terminal.sessions': () =>
      terminals &&
      ((deliver) =>
        terminals.onSessionsDelta((delta) =>
          deliver(
            ownWindow
              ? delta
              : { upserts: delta.upserts.map((session) => projectTerminalSession(session)), removed: delta.removed },
          ),
        )),
    // A first message could not be typed into its agent: the client takes it with `terminal.takeUndeliveredPrompts`.
    'terminal.promptUndelivered': () => terminals && ((deliver) => terminals.onPromptUndelivered(() => deliver({}))),
    'cliRuntimes.output': ({ cli, hostId }) =>
      runtimes &&
      ((deliver) =>
        runtimes.onOutput((ran, on, chunk) => {
          if (ran === cli && on === (hostId ?? 'local')) deliver({ chunk })
        })),
    'cliRuntimes.updateAllProgress': () =>
      runtimes && ((deliver) => runtimes.onUpdateAllProgress((items) => deliver({ items }))),
    'cliVersions.changed': () => runtimes?.onAdvisoriesChanged,
    'cliModels.changed': () => agentSettings?.onModelsChanged,
    'agentSync.setupChanged': () => options.agentSetupMode?.onChanged,
    'homeMachine.changed': () => options.homeMachine?.onChanged,
    'homeMachine.replaced': () => options.homeMachine?.onReplaced,
    'places.changed': () => options.sharedPlaces?.onChanged,
    'personSettings.changed': () => agentSettings?.onHeldSettingsChanged,
    'launchSettings.changed': () => agentSettings?.onLaunchSettingsChanged,
    'usageLimits.changed': () => chatStores?.onUsageLimitsChanged,
    'usageLimitResumes.changed': () => chatStores?.onUsageLimitResumesChanged,
    'schedules.changed': () => options.schedules?.onChanged,
    'computer.changed': ({ resident }) =>
      residentComputer && ((deliver) => residentComputer.followView(resident, caller, deliver)),
    'computer.frames': ({ resident, maxWidth }) =>
      residentComputer && ((deliver) => residentComputer.followFrames({ resident, maxWidth }, caller, deliver)),
  }

  // The rest, each opened its own way. A push topic in neither table does not compile.
  const streams: { readonly [T in StreamTopic]: (id: string, params: StudioTopicParams<T>) => void } = {
    'conversation.queued': followed('conversation.queued', watches.watchQueued, (messages, key) => ({
      type: 'queued',
      key,
      messages,
    })),
    'conversation.scheduled': followed('conversation.scheduled', watches.watchScheduled, (messages, key) => ({
      type: 'scheduled',
      key,
      messages,
    })),
    'conversation.usageLimits': followed('conversation.usageLimits', watches.watchUsageLimits, (limits, key) => ({
      type: 'usageLimits',
      key,
      ...limits,
    })),
    'conversation.subagents': followed('conversation.subagents', watches.watchSubagents, (subagents, key) => ({
      type: 'subagents',
      key,
      subagents,
    })),
    'conversation.changes': followed('conversation.changes', watches.watchChanges, (said, key) => ({
      type: 'changes',
      key,
      ...said,
    })),
    'files.watchPath': (id, params) =>
      subscribeOpening(
        id,
        'files.watchPath',
        (asking, deliver) => served.watchPath(params, asking, deliver),
        copy.server.rpc.studioRpcConnection.buildDogCouldNotWatchThat,
      ),
    // Retained while the client follows it, released when the stream ends.
    'git.checkoutChanged': (id, { checkoutPath }) =>
      subscribeOpening(
        id,
        'git.checkoutChanged',
        (asking, deliver) => served.followCheckout(checkoutPath, asking, deliver),
        copy.server.rpc.studioRpcConnection.buildDogCouldNotFollowThat,
      ),
    'skillSources.updated': (id) =>
      // Held to the local sources this client could name, as `skillSources.checkUpdates` is.
      subscribeFeed(id, 'skillSources.updated', options.agentSkills?.onSourcesUpdated, (check, asking) =>
        served.skillSourceUpdatesFor(check, asking),
      ),
    'extension.studioEvents': subscribeStudioEvents,
    'terminal.output': subscribeTerminalOutput,
    'surfaces.panel': subscribeSurfacePanel,
    'agentSurfaces.surface': subscribeAgentSurface,
    // What one chat's agent asks for in secret (agent-secrets.ts), as asks alone: nothing that is pushed holds a value.
    'agentSecrets.asks': (id, { key }) => {
      const { agentSecrets } = options
      if (!agentSecrets) return refuseUnserved(id, 'agentSecrets.asks')
      const chat = resolved(id, key)
      if (chat)
        subscribeFeed(id, 'agentSecrets.asks', (deliver) =>
          agentSecrets.follow(chatOf(chat), (asks) => deliver({ asks })),
        )
    },
    'artifacts.list': (id, { key }) => {
      const kept = options.artifacts
      if (!kept) return refuseUnserved(id, 'artifacts.list')
      const chat = resolved(id, key)
      if (chat)
        subscribeFeed(id, 'artifacts.list', (deliver) =>
          kept.follow(chatOf(chat), (artifacts) => deliver({ artifacts })),
        )
    },
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  function request(frame: StudioRequestFrame, grant: StudioGrant): void {
    if (!isStudioMethod(frame.method)) {
      refuseRequest(frame.id, {
        code: 'unknown_method',
        message: copy.server.rpc.studioRpcConnection.noMethod(frame.method),
      })
      return
    }
    const method = frame.method
    const mutation = STUDIO_METHODS[method].mutation
    // Bounded per connection: one client cannot queue unbounded reads or
    // turns. Over the bound the request is answered busy, and the connection
    // stays open.
    if (mutation ? commandsInFlight >= maxCommands : readsInFlight >= maxReads) {
      refuseRequest(frame.id, {
        code: 'busy',
        message: copy.server.rpc.studioRpcConnection.tooManyRequestsAreIn,
        retryAfterMs: BUSY_RETRY_MS,
      })
      return
    }
    // And bounded across the client's connections: a request still running
    // after its connection closed counts until it ends, so closing and
    // reopening sockets does not pile up work.
    const release = options.workBudget ? options.workBudget.acquire() : () => undefined
    if (!release) {
      refuseRequest(frame.id, {
        code: 'busy',
        message: copy.server.rpc.studioRpcConnection.tooManyRequestsFromThis,
        retryAfterMs: BUSY_RETRY_MS,
      })
      return
    }
    if (mutation) commandsInFlight++
    else readsInFlight++
    void router
      .handle(grant, method, frame.params, context)
      .then(
        (answer) => respond(frame.id, answer),
        () =>
          refuseRequest(frame.id, {
            code: 'unavailable',
            message: copy.server.rpc.studioRpcConnection.buildDogCouldNotCarryThat,
          }),
      )
      .finally(() => {
        if (mutation) commandsInFlight--
        else readsInFlight--
        release()
      })
  }

  function hello(value: unknown): void {
    clearTimeout(helloTimer)
    const frame = parseStudioClientFrame(value)
    if (!frame || frame.t !== 'hello') {
      bye('hello_required', copy.server.rpc.studioRpcConnection.theFirstFrameMustBe)
      return
    }
    const info = options.welcome()
    const incompatible = studioIncompatibility(
      {
        version: info.server.version,
        protocolVersion: info.protocolVersion,
        minProtocolVersion: info.minProtocolVersion,
      },
      { protocolVersion: frame.protocolVersion, minProtocolVersion: frame.minProtocolVersion ?? frame.protocolVersion },
    )
    // A client that cannot speak this Studio's protocol is closed, unless it
    // asked to keep a connection for the update methods and authenticates
    // with a token: a pairing code is never spent on a client that could not
    // use what it pairs.
    // Before authentication, the refusal names the protocol numbers and not
    // this Studio's version: in the client's words, with this Studio's window
    // for the client to judge which side is behind.
    if (
      incompatible &&
      !(frame.client.capabilities?.includes(STUDIO_UPDATE_SESSION_CAPABILITY) && 'token' in frame.auth)
    ) {
      const window = { protocolVersion: info.protocolVersion, minProtocolVersion: info.minProtocolVersion }
      const refused = studioIncompatibility(window, {
        protocolVersion: frame.protocolVersion,
        minProtocolVersion: frame.minProtocolVersion ?? frame.protocolVersion,
      })
      bye('unsupported_protocol_version', refused?.message ?? incompatible.message, undefined, window)
      return
    }
    const outcome = authenticator.authenticate(frame.auth, frame.client)
    if (!outcome.ok) {
      options.audit?.({
        clientId: null,
        clientName: frame.client.name,
        tool: 'studio.auth_refused',
        ok: false,
        code: 'unauthorized',
        durationMs: 0,
      })
      bye('unauthorized', outcome.message)
      return
    }
    // One app cannot take every connection the listener allows.
    if (options.admitClient && !options.admitClient(outcome.grant.clientId)) {
      bye('too_many_connections', copy.server.rpc.studioRpcConnection.thisAppHasAsMany, 1_000)
      return
    }
    state = incompatible ? 'incompatible' : 'open'
    if (options.ownViewFor) settleView(options.ownViewFor(outcome.grant))
    clientId = outcome.grant.clientId
    clientName = outcome.grant.name
    // Under its client id: one client's name for its run never reaches another's.
    if (frame.client.instanceId) clientRun = `${clientId}\0${frame.client.instanceId}`
    if (outcome.pairingToken) options.audit?.({ clientId, clientName, tool: 'studio.paired', ok: true, durationMs: 0 })
    // Revocation and a narrowed grant reach a connection that is open now,
    // not just its next request.
    releases.push(
      authenticator.onRevoked((revoked) => {
        if (revoked === clientId) bye('revoked', copy.server.rpc.studioRpcConnection.thisAppWasRevokedIn)
      }),
      authenticator.onGrantChanged((changed) => {
        if (changed === clientId) refreshGrant()
      }),
    )
    authenticator.recordSeen?.(clientId)
    if (incompatible) {
      // In place of the welcome: who this Studio is, which side is behind,
      // and how it is updated. No tools are attached and no stream opens.
      enqueueLive({
        t: 'incompatible',
        protocolVersion: info.protocolVersion,
        minProtocolVersion: info.minProtocolVersion,
        server: info.server,
        environment: info.environment,
        ...incompatible,
        update: router.updateStatus(),
      })
      return
    }
    enqueueLive({
      t: 'welcome',
      ...info,
      grant: outcome.grant,
      ...(outcome.pairingToken ? { pairing: { token: outcome.pairingToken } } : {}),
    })
    // Attached once its welcome is queued, so no call reaches it before the welcome it waits for.
    if (options.tools && studioGrantPrincipal(outcome.grant).permissions.has('tools:offer')) {
      options.tools.attach(toolsConnection(outcome.grant, frame.client))
      toolsAttached = true
    }
  }

  /**
   * This connection as the registry holds it. What kind of client it is, and
   * so which of the shell's toolsets it may offer, is read only from an
   * owner's grant, or asserted by the transport for the desktop's own port.
   */
  function toolsConnection(grant: StudioGrant, client: StudioClientInfo): ClientToolConnection {
    const shellPort = options.shell === true
    const kind = shellPort ? 'desktop' : grant.owner ? (client.kind ?? 'app') : 'app'
    const shell: ClientToolConnection['shell'] = shellPort
      ? 'all'
      : !grant.owner || options.pairedDevice === true
        ? null
        : kind === 'desktop'
          ? 'all'
          : kind === 'headless'
            ? ['browser']
            : null
    return {
      connectionId: options.connectionId,
      clientId: grant.clientId,
      clientName: grant.owner && client.name ? client.name : grant.name,
      kind,
      // A client that names no process run gets one of its own per connection.
      instanceId: client.instanceId ?? `connection-${options.connectionId}-${randomBytes(6).toString('hex')}`,
      owner: grant.owner,
      // The desktop on the server's own machine reaches it over the shell port.
      home: shellPort,
      shell,
      audited: !shellPort,
      send: (toolFrame) => enqueueLive(toolFrame),
    }
  }

  /** The grant as it is now, or null after closing for a revoked client. */
  function liveGrant(): StudioGrant | null {
    const grant = clientId ? authenticator.grantFor(clientId) : null
    if (!grant) bye('revoked', copy.server.rpc.studioRpcConnection.thisAppWasRevokedIn)
    return grant
  }

  function refreshGrant(): void {
    const grant = liveGrant()
    if (!grant) return
    // A device paired again as more or less than the owner's own is shown a
    // different view from here on; it comes back for it rather than mixing the two.
    if (options.ownViewFor && options.ownViewFor(grant) !== ownWindow) {
      bye(
        'resync_required',
        options.pairedDevice === true
          ? copy.server.studioConnection.pairingChanged
          : copy.server.studioConnection.grantChanged,
        options.resyncRetryAfterMs?.(grant.clientId) ?? 1_000,
      )
      return
    }
    for (const subscription of [...subscriptions.values()]) {
      const decision = authorizeStudioTopic(grant, subscription.topic)
      if (decision.ok) continue
      const scope =
        decision.reason === 'permission_required'
          ? studioRefusedGrantName(STUDIO_TOPICS[subscription.topic], decision.permission)
          : (STUDIO_TOPICS[subscription.topic].scope ?? null)
      dropSubscription(subscription)
      subscriptionFailed(
        subscription.id,
        'scope_required',
        copy.server.rpc.studioRpcConnection.thisAppsGrantNoLongerIncludes(scope),
      )
    }
  }

  function handleLine(line: string): void {
    if (!line.trim()) return
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      bye('invalid_frame', copy.server.rpc.studioRpcConnection.aFrameWasNotJSON)
      return
    }
    if (state === 'hello') {
      hello(value)
      return
    }
    const frame = parseStudioClientFrame(value)
    if (!frame) {
      // An answer to a call is never answered back: one Studio cannot read is
      // dropped. A reply that still names its call settles it `invalid_result`,
      // so the agent is not left to the call's deadline.
      const type = (value as { t?: unknown } | null)?.t
      if ((type === 'reply' || type === 'progress') && toolsAttached) {
        options.log?.(`BuildDog RPC dropped a ${type} it could not read from ${clientName || 'a client'}.`)
        const callId = (value as { id?: unknown }).id
        if (type === 'reply' && typeof callId === 'string' && callId.length > 0 && callId.length <= 200)
          options.tools?.unreadableReply(options.connectionId, callId)
        return
      }
      const ids = studioClientFrameIds(value)
      const message = copy.server.rpc.studioRpcConnection.thatFrameIsNotIn
      if (ids.requestId) refuseRequest(ids.requestId, { code: 'invalid_frame', message })
      else if (ids.subscriptionId) subscriptionFailed(ids.subscriptionId, 'invalid_frame', message)
      else bye('invalid_frame', message)
      return
    }
    if (frame.t === 'hello') {
      bye('invalid_frame', copy.server.rpc.studioRpcConnection.thisConnectionHasAlreadySaid)
      return
    }
    const grant = liveGrant()
    if (!grant) return
    if (frame.t === 'reply' || frame.t === 'progress') {
      if (!toolsAttached || !options.tools?.mayAnswer(options.connectionId)) {
        bye('invalid_frame', copy.server.rpc.studioRpcConnection.thisConnectionWasNeverSent)
        return
      }
      if (frame.t === 'reply') options.tools.reply(options.connectionId, frame)
      else options.tools.progress(options.connectionId, frame)
      return
    }
    if (state === 'incompatible') {
      outOfWindow(frame, grant)
      return
    }
    if (frame.t === 'req') request(frame, grant)
    else if (frame.t === 'sub') subscribe(frame, grant)
    else {
      const subscription = subscriptions.get(frame.id)
      if (subscription) dropSubscription(subscription)
    }
  }

  /** On a connection kept for the update methods: those are served, and nothing else. */
  function outOfWindow(
    frame: StudioRequestFrame | StudioSubscribeFrame | { t: 'unsub'; id: string },
    grant: StudioGrant,
  ) {
    const message = copy.server.rpc.studioRpcConnection.thisConnectionServesOnlyThe
    if (frame.t === 'req') {
      if ((STUDIO_UPDATE_SESSION_METHODS as readonly string[]).includes(frame.method)) request(frame, grant)
      else refuseRequest(frame.id, { code: 'unsupported_protocol_version', message })
    } else if (frame.t === 'sub') subscriptionFailed(frame.id, 'unsupported_protocol_version', message)
  }

  /** A line over the cap, refused under the id at its start: a client puts ids ahead of a long message. */
  function refuseOversized(prefix: string): void {
    const field = (name: string) => new RegExp(`"${name}"\\s*:\\s*"([^"\\\\]{1,200})"`).exec(prefix)?.[1]
    const message = copy.server.studioConnection.aFrameMayBeAt(STUDIO_MAX_CLIENT_FRAME_BYTES)
    const id = field('id')
    const type = field('t')
    if (state !== 'hello' && id && type === 'req') refuseRequest(id, { code: 'too_large', message })
    else if (state !== 'hello' && id && type === 'sub') subscriptionFailed(id, 'too_large', message)
    else bye('invalid_frame', message)
  }

  let parts: Buffer[] = []
  let size = 0
  let skipping: { prefix: string; skipped: number } | null = null
  socket.on('data', (chunk: Buffer | string) => {
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    let start = 0
    while (state !== 'closed' && start <= data.length) {
      const newline = data.indexOf(0x0a, start)
      const piece = data.subarray(start, newline === -1 ? data.length : newline)
      const limit = state === 'hello' ? MAX_HELLO_BYTES : STUDIO_MAX_CLIENT_FRAME_BYTES
      if (skipping) {
        skipping.skipped += piece.length
        if (skipping.skipped > MAX_SKIPPED_CLIENT_FRAME_BYTES) {
          bye('invalid_frame', copy.server.rpc.studioRpcConnection.aFrameFarOverThe)
          return
        }
      } else if (size + piece.length > limit) {
        if (state === 'hello') {
          bye('hello_required', copy.server.rpc.studioRpcConnection.theFirstFrameMustBe2)
          return
        }
        skipping = {
          prefix: Buffer.concat([...parts, piece])
            .subarray(0, 4096)
            .toString('utf8'),
          skipped: size + piece.length,
        }
        parts = []
        size = 0
      } else if (piece.length) {
        parts.push(piece)
        size += piece.length
      }
      if (newline === -1) return
      if (skipping) {
        const { prefix } = skipping
        skipping = null
        refuseOversized(prefix)
      } else {
        const line = Buffer.concat(parts).toString('utf8')
        parts = []
        size = 0
        // A fault handling one frame must not reach the event loop of the app
        // this runs inside: the client is told, and resumes on a new connection.
        try {
          handleLine(line)
        } catch (error) {
          options.log?.(`BuildDog RPC frame failed: ${errorMessage(error)}`)
          bye('internal_error', copy.server.rpc.studioRpcConnection.buildDogCouldNotHandleThat, 1_000)
          return
        }
      }
      start = newline + 1
    }
  })
  socket.on('end', () => shutdown())
  socket.on('close', () => shutdown())
  socket.on('error', () => shutdown())

  helloTimer = setTimeout(() => {
    // With a delay: a hello that came too late is a slow machine, not a
    // client that will never say one, and a client may connect again.
    if (state === 'hello') bye('hello_required', copy.server.rpc.studioRpcConnection.noHelloArrivedInTime, 1_000)
  }, options.helloTimeoutMs ?? STUDIO_HELLO_TIMEOUT_MS)
  helloTimer.unref?.()

  return connection
}

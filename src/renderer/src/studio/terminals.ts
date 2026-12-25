import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  STUDIO_TERMINALS_CAPABILITY,
  STUDIO_TERMINAL_MAX_WRITE_UNITS,
  type TerminalOpenParams,
  type TerminalOutputEvent,
  type TerminalStreamPosition,
} from '../../../../packages/studio-protocol/src/public'
import type {
  AgentCli,
  CliRuntimeSettings,
  TerminalPromptUndelivered,
  TerminalSessionSnapshot,
  TerminalSessionsDelta,
  TerminalSpawnMetadata,
  TerminalSpawnResult,
  TerminalVisibilityOptions,
} from '../../../shared/electron-api'
import {
  holdEnvironmentStudio,
  withEnvironmentStudio,
  type EnvironmentHold,
  type EnvironmentTarget,
} from './environmentStudio'
import { watchWindowStudio, windowStudioClient, windowStudioState } from './windowStudioClient'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import { randomId } from '../../../shared/random-id'

// Terminals over the Studio protocol (`terminal.*` in
// packages/studio-protocol/src/terminals.ts). A Studio runs the ptys; a pane
// follows a session's output, opens it, types into it and says what it parsed.
//
// The terminals of one Studio are reached over one connection to it: the
// window's own Studio's (the exports below, which every caller on this
// computer uses), or another environment's that this window holds
// (`terminalsOn`), such as a paired desktop's, whose own server runs the
// shells of the chats there. The two are the same code over a different
// connection, so a pane on another machine reconnects, resends and acks as a
// pane here does. That server decides who may open a shell there: its
// terminal methods are an owner's, which the owner's own paired device is.
//
// What each one keeps so a pane does not have to:
//
// - One `terminal.output` subscription per session, shared by every listener
//   in the window, bound to the connection's current client. A subscription
//   that fails is tried again; a client that is replaced (one that closed for
//   good) is left for the new one; and after any reconnect a pane that was
//   showing is shown again, since the Studio routes output to the
//   subscription that last opened or showed the terminal, and that one was the
//   old connection's. It says how far into the output the pane got, and is sent
//   what it missed; a pane that cannot say is painted in full.
// - Writes in order, one in flight per terminal, a paste longer than the
//   protocol's limit split into pieces. Every piece carries this window's
//   writer id for the terminal and the next `seq`, so a piece the client sends
//   again after a reconnect is dropped by the Studio rather than typed twice.
// - The sessions stream, subscribed again (and the list asked for again) on a
//   new client or connection, and tried again until its first connect works.
// - For another environment, a hold on the window's connection to it while a
//   pane follows a terminal there, so the connection is not closed for idling
//   under a shell that is quietly waiting for input.

const RETRY_MS = [250, 1_000, 2_000, 5_000]

// How long one ask of another environment waits for its connection.
const ELSEWHERE_ASK_MS = 15_000

// A stream Studio refused for what the grant or the Studio is (a browser tab
// holds no terminal scope; an owner's stream; a Studio that serves none) is
// not asked again on a timer, which would only be refused again: the next
// time the connection opens, it is (the grant may have changed).
const REFUSED_FOR_GOOD = new Set([
  'scope_required',
  'owner_required',
  'permission_required',
  'local_only',
  'unavailable',
])
const refusedForGood = (error?: { code?: string }): boolean =>
  error?.code !== undefined && REFUSED_FOR_GOOD.has(error.code)
// No connection has refused anything yet.
const NEVER_REFUSED = -1

type Api = Parameters<typeof windowStudioClient>[0]

function windowApi(): Api | null {
  const api = typeof window === 'undefined' ? null : (window.api as Api | undefined)
  return typeof api?.studioWindowTicket === 'function' ? api : null
}

// ── The connection a set of terminals is reached over ───────────────────────

type TerminalsConnection = {
  /** The client of the Studio that runs the terminals, when it serves them; rejects otherwise. */
  client(): Promise<StudioClient>
  /** Hear each time the connection opens, a reconnect included; null when there is nothing yet to watch. */
  onOpen(listener: () => void): (() => void) | null
  /** Keep the connection open while something follows a terminal on it; the returned call lets it go. */
  hold(): () => void
}

/** The window's own Studio, over the client the window already holds. */
const windowConnection: TerminalsConnection = {
  async client() {
    const api = windowApi()
    if (!api) throw new Error(copy.studio.terminals.thisWindowHasNoBuildDog)
    const client = await windowStudioClient(api)
    if (!client.supports(STUDIO_TERMINALS_CAPABILITY)) throw new Error(copy.studio.terminals.thisCopyOfBuildDogDoes)
    return client
  },
  onOpen(listener) {
    const api = windowApi()
    if (!api) return null
    return watchWindowStudio(api, () => {
      if (windowStudioState(api) === 'open') listener()
    })
  },
  // The window keeps its own client for as long as it lives.
  hold: () => () => undefined,
}

/**
 * Another environment's Studio, over this window's connection to it
 * (`environmentStudio.ts`). While anything holds it, one hold is kept on that
 * connection and its state is heard. A connection that ends for good (its
 * route parked or forgotten) lets that hold go, and the next ask opens and
 * holds a new one. Nothing dials again on its own: the callers' own retries
 * pace it.
 */
function environmentConnection(target: EnvironmentTarget): TerminalsConnection {
  const listeners = new Set<() => void>()
  let holders = 0
  let held: { hold: EnvironmentHold; stop: () => void } | null = null
  const letGo = () => {
    if (!held) return
    const { hold, stop } = held
    held = null
    stop()
    hold.release()
  }
  const take = (): void => {
    if (held) return
    const hold = holdEnvironmentStudio(target)
    const stop = hold.onState((state) => {
      if (state === 'open') for (const listener of [...listeners]) listener()
    })
    const entry = { hold, stop }
    held = entry
    const ended = () => {
      if (held === entry) letGo()
    }
    hold.client.then((client) => client.closed.then(ended, ended), ended)
  }
  return {
    async client() {
      if (holders > 0) take()
      return withEnvironmentStudio(
        target,
        async (client) => {
          if (!client.supports(STUDIO_TERMINALS_CAPABILITY))
            throw new Error(copy.studio.terminals.thisCopyOfBuildDogDoes)
          return client
        },
        { timeoutMs: ELSEWHERE_ASK_MS },
      )
    },
    onOpen(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    hold() {
      holders += 1
      take()
      let released = false
      return () => {
        if (released) return
        released = true
        holders -= 1
        if (holders === 0) letGo()
      }
    },
  }
}

// ── One Studio's terminals ──────────────────────────────────────────────────

type Listeners = {
  replay: Set<(data: string) => void>
  data: Set<(data: string) => void>
  exit: Set<(code: number) => void>
  error: Set<(message: string) => void>
}

type Follow = {
  sessionId: string
  listeners: Listeners
  client: StudioClient | null
  stop: (() => void) | null
  binding: boolean
  retries: number
  retry: ReturnType<typeof setTimeout> | null
  /** What the pane last said: whether it shows the terminal, and on which connection it said so. */
  visible: boolean | null
  shownOn: number
  /**
   * How far into the session's output the pane holds everything: undefined
   * while it holds nothing (just built), null once that cannot be said, until
   * a replay says it again.
   */
  held: TerminalStreamPosition | null | undefined
  /** The connection that refused it for good, if one did: that one is not asked again. */
  refusedOn: number
  /** Lets go of the connection's hold once nothing listens. */
  release: () => void
}

type Writer = { id: string; seq: number; queue: Promise<unknown> }

function openParams(
  sessionId: string,
  cols: number,
  rows: number,
  cwd?: string,
  resume?: boolean,
  cli?: AgentCli,
  initialPrompt?: string,
  cliRuntimes?: Partial<Record<AgentCli, Partial<CliRuntimeSettings>>>,
  shellOnly?: boolean,
  metadata?: TerminalSpawnMetadata,
): TerminalOpenParams & { commandId: string } {
  const params: Record<string, unknown> = { ...metadata, sessionId, cols, rows, commandId: randomId() }
  const optional = { cwd, resume, cli, initialPrompt, cliRuntimes, shellOnly }
  for (const [name, value] of Object.entries(optional)) if (value !== undefined) params[name] = value
  for (const [name, value] of Object.entries(params)) if (value === undefined) delete params[name]
  return params as TerminalOpenParams & { commandId: string }
}

function failed(sessionId: string, error: unknown): TerminalSpawnResult {
  return { ok: false, sessionId, message: errorMessage(error), exitCode: 1 }
}

/**
 * Pieces of at most `max` UTF-16 units, never splitting a surrogate pair: a
 * paste of any length goes as several writes, each within the protocol's
 * limit (and so within the client's frame cap, escapes included).
 */
export function terminalWritePieces(data: string, max = STUDIO_TERMINAL_MAX_WRITE_UNITS): string[] {
  const pieces: string[] = []
  let start = 0
  while (start < data.length) {
    let end = Math.min(start + max, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff && end - 1 > start) end -= 1
    pieces.push(data.slice(start, end))
    start = end
  }
  return pieces
}

function createTerminals(connection: TerminalsConnection) {
  // Bumped every time the connection opens: a pane shown on an earlier one is
  // shown again on this one.
  let connectionGeneration = 0
  let watching: (() => void) | null = null
  const onConnectionOpen = new Set<() => void>()
  const follows = new Map<string, Follow>()
  const writers = new Map<string, Writer>()

  function watchConnection(): void {
    if (watching) return
    watching = connection.onOpen(() => {
      connectionGeneration += 1
      // After the client has subscribed its streams again: it does that just
      // after saying it is open, and a re-show must reach the new subscription.
      setTimeout(() => {
        for (const listener of [...onConnectionOpen]) listener()
      }, 0)
    })
  }

  /** The connection's client, when it serves terminals; rejects otherwise. */
  async function terminalsClient(sessionId?: string): Promise<StudioClient> {
    const client = await connection.client()
    const follow = sessionId === undefined ? undefined : follows.get(sessionId)
    if (follow) subscribeOn(follow, client)
    return client
  }

  // ── Output ────────────────────────────────────────────────────────────────

  function listenerCount(follow: Follow): number {
    const { replay, data, exit, error } = follow.listeners
    return replay.size + data.size + exit.size + error.size
  }

  function dispatch(follow: Follow, event: TerminalOutputEvent): void {
    const call = <T>(listeners: Set<(value: T) => void>, value: T) => {
      for (const listener of [...listeners]) {
        try {
          listener(value)
        } catch (error) {
          console.warn('[terminals] an output listener failed', error)
        }
      }
    }
    if (event.type === 'replay') {
      follow.held = event.at ?? null
      call(follow.listeners.replay, event.data)
    } else if (event.type === 'data') call(follow.listeners.data, takeData(follow, event))
    else if (event.type === 'error') call(follow.listeners.error, event.message)
    else {
      // An exit is heard once, as a terminal's process ends once.
      const exits = [...follow.listeners.exit]
      follow.listeners.exit.clear()
      for (const listener of exits) {
        try {
          listener(event.exitCode)
        } catch (error) {
          console.warn('[terminals] an exit listener failed', error)
        }
      }
    }
  }

  /**
   * Note how far this data brings the pane, and answer what of it the pane
   * does not hold yet: a show the client sent again after a second drop is
   * answered from where the pane was at the first.
   */
  function takeData(follow: Follow, { data, at }: Extract<TerminalOutputEvent, { type: 'data' }>): string {
    const { held } = follow
    follow.held = null
    if (!at || follow.listeners.data.size === 0) return data
    const reached = { stream: at.stream, offset: at.offset }
    // A stream from its start, on a pane that holds nothing or all it was sent of the last one.
    if (held?.stream !== at.stream) {
      if (held !== null && at.from === 0) follow.held = reached
      return data
    }
    if (at.from > held.offset) return data
    if (at.from === held.offset) {
      follow.held = reached
      return data
    }
    follow.held = reached.offset > held.offset ? reached : held
    const fresh = new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      new TextEncoder().encode(data).subarray(held.offset - at.from),
    )
    // The Studio counts all of it as sent, so the part no pane will parse is answered for here.
    ackTerminal(follow.sessionId, data.length - fresh.length)
    return fresh
  }

  function ackTerminal(sessionId: string, units: number): void {
    const client = follows.get(sessionId)?.client
    if (!client || client.state !== 'open' || !(units > 0)) return
    void client.request('terminal.ack', { sessionId, units: Math.floor(units) }).catch(() => undefined)
  }

  function retryBind(follow: Follow): void {
    if (follow.retry || follows.get(follow.sessionId) !== follow) return
    const delay = RETRY_MS[Math.min(follow.retries, RETRY_MS.length - 1)]
    follow.retries += 1
    follow.retry = setTimeout(() => {
      follow.retry = null
      bind(follow)
    }, delay)
  }

  /** Subscribe the session's output on the connection's current client, unless it already is. */
  function bind(follow: Follow): void {
    if (follow.binding || follows.get(follow.sessionId) !== follow) return
    follow.binding = true
    terminalsClient().then(
      (client) => {
        follow.binding = false
        subscribeOn(follow, client)
      },
      () => {
        follow.binding = false
        retryBind(follow)
      },
    )
  }

  /**
   * Subscribe the follow on this client, now, unless it already is. A call that
   * takes the output over (an open, a show) does this on its own client just
   * before it is sent, so the Studio has the subscription when the call arrives.
   */
  function subscribeOn(follow: Follow, client: StudioClient): void {
    if (follows.get(follow.sessionId) !== follow) return
    if (follow.client === client && follow.stop) return
    follow.stop?.()
    follow.client = client
    follow.retries = 0
    const stop = client.subscribe(
      'terminal.output',
      { sessionId: follow.sessionId },
      {
        onPayload: (event) => dispatch(follow, event),
        // Ended for good (refused, or the client closed): the next client,
        // or a later try, takes over. A drop the client resumes is no end.
        onEnd: (error) => {
          if (follow.stop !== stop) return
          follow.stop = null
          follow.client = null
          if (refusedForGood(error)) follow.refusedOn = connectionGeneration
          else retryBind(follow)
        },
      },
    )
    follow.stop = stop
  }

  /** On a new connection: subscribe on the client it belongs to, and show again what the pane was showing. */
  function rebindAll(): void {
    for (const follow of follows.values()) {
      if (follow.client && follow.client.state === 'closed') {
        follow.stop?.()
        follow.stop = null
        follow.client = null
      }
      // The connection's open is heard a turn after it opens, so a stream asked
      // for at once can already have been refused on it: ask on the next one.
      if (follow.refusedOn !== connectionGeneration) bind(follow)
      if (follow.visible === true && follow.shownOn < connectionGeneration) {
        follow.shownOn = connectionGeneration
        void terminalsClient(follow.sessionId)
          .then((client) =>
            client.request('terminal.setVisible', {
              sessionId: follow.sessionId,
              visible: true,
              ...(follow.held ? { after: follow.held } : { freshPane: true }),
            }),
          )
          .catch(() => undefined)
      }
    }
  }

  function followOf(sessionId: string): Follow {
    let follow = follows.get(sessionId)
    if (follow) return follow
    watchConnection()
    onConnectionOpen.add(rebindAll)
    follow = {
      sessionId,
      listeners: { replay: new Set(), data: new Set(), exit: new Set(), error: new Set() },
      client: null,
      stop: null,
      binding: false,
      retries: 0,
      retry: null,
      visible: null,
      shownOn: 0,
      held: undefined,
      refusedOn: NEVER_REFUSED,
      release: connection.hold(),
    }
    follows.set(sessionId, follow)
    bind(follow)
    return follow
  }

  function listen<K extends keyof Listeners>(
    sessionId: string,
    kind: K,
    listener: Listeners[K] extends Set<infer L> ? L : never,
  ): () => void {
    const follow = followOf(sessionId)
    const set = follow.listeners[kind] as Set<typeof listener>
    set.add(listener)
    return () => {
      set.delete(listener)
      if (listenerCount(follow) > 0 || follows.get(sessionId) !== follow) return
      follows.delete(sessionId)
      if (follow.retry) clearTimeout(follow.retry)
      follow.stop?.()
      follow.release()
    }
  }

  /** The pane was just built: whatever was painted before it is not on it. */
  function noteFreshPane(sessionId: string): void {
    const follow = follows.get(sessionId)
    if (follow) follow.held = undefined
  }

  function noteShown(sessionId: string, visible: boolean): void {
    const follow = follows.get(sessionId)
    if (!follow) return
    follow.visible = visible
    follow.shownOn = connectionGeneration
  }

  // ── The sessions ──────────────────────────────────────────────────────────

  function followPush(
    topic: 'terminal.sessions' | 'terminal.promptUndelivered',
    onPayload: (payload: unknown) => void,
    onResubscribed?: () => void,
  ): () => void {
    let alive = true
    let client: StudioClient | null = null
    let stop: (() => void) | null = null
    let retries = 0
    let retry: ReturnType<typeof setTimeout> | null = null
    let refusedOn = NEVER_REFUSED
    const release = connection.hold()
    const later = () => {
      if (!alive || retry) return
      retry = setTimeout(
        () => {
          retry = null
          subscribe()
        },
        RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)],
      )
    }
    const subscribe = () => {
      terminalsClient().then(
        (current) => {
          if (!alive) return
          if (current !== client || !stop) {
            stop?.()
            client = current
            retries = 0
            const own = current.subscribe(
              topic,
              {},
              {
                onPayload,
                onEnd: (error) => {
                  if (stop !== own) return
                  stop = null
                  client = null
                  if (refusedForGood(error)) refusedOn = connectionGeneration
                  else later()
                },
              },
            )
            stop = own
          }
          onResubscribed?.()
        },
        () => later(),
      )
    }
    watchConnection()
    // Heard a turn after the connection opens: the first ask, made at once, can
    // already have been refused on it, and asking again would only be refused.
    const reopen = () => {
      if (refusedOn !== connectionGeneration) subscribe()
    }
    onConnectionOpen.add(reopen)
    subscribe()
    return () => {
      alive = false
      onConnectionOpen.delete(reopen)
      if (retry) clearTimeout(retry)
      stop?.()
      release()
    }
  }

  return {
    /** The session's screen in full: on open, on show after it was hidden, and after a reconnect. */
    onTerminalReplay(sessionId: string, listener: (data: string) => void): () => void {
      return listen(sessionId, 'replay', listener)
    },

    /** What the session printed since. */
    onTerminalData(sessionId: string, listener: (data: string) => void): () => void {
      return listen(sessionId, 'data', listener)
    },

    /** The session's process ended; heard once. */
    onTerminalExit(sessionId: string, listener: (code: number) => void): () => void {
      return listen(sessionId, 'exit', listener)
    },

    /** Why the session could not start. */
    onTerminalError(sessionId: string, listener: (message: string) => void): () => void {
      return listen(sessionId, 'error', listener)
    },

    /**
     * Start the session, or attach to it when it runs (the pane is replayed to).
     * Follow its output first: the open takes the output over for this window's
     * subscription.
     */
    async openTerminal(...args: Parameters<typeof openParams>): Promise<TerminalSpawnResult> {
      const params = openParams(...args)
      try {
        const client = await terminalsClient(params.sessionId)
        noteShown(params.sessionId, params.visible !== false)
        noteFreshPane(params.sessionId)
        return await client.request('terminal.open', params)
      } catch (error) {
        return failed(params.sessionId, error)
      }
    },

    /** Start a suspended session's process again. */
    async resumeTerminal(...args: Parameters<typeof openParams>): Promise<TerminalSpawnResult> {
      const params = openParams(...args)
      try {
        const client = await terminalsClient(params.sessionId)
        noteShown(params.sessionId, params.visible !== false)
        return await client.request('terminal.resume', params)
      } catch (error) {
        return failed(params.sessionId, error)
      }
    },

    async setTerminalVisible(sessionId: string, visible: boolean, options?: TerminalVisibilityOptions): Promise<void> {
      const client = await terminalsClient(sessionId)
      const freshPane = options?.freshPane === true
      if (freshPane) noteFreshPane(sessionId)
      // Hidden across a reconnect: the Studio no longer knows what this pane holds.
      const follow = follows.get(sessionId)
      const after = visible && !freshPane && follow && follow.shownOn < connectionGeneration ? follow.held : null
      noteShown(sessionId, visible)
      await client.request('terminal.setVisible', {
        sessionId,
        visible,
        ...(freshPane ? { freshPane: true } : {}),
        ...(after ? { after } : {}),
      })
    },

    /** Best effort, as a resize always was: one that cannot reach the Studio is dropped, and the next one says the size. */
    async resizeTerminal(sessionId: string, cols: number, rows: number): Promise<void> {
      const cells = (value: number) => Math.max(1, Math.min(2000, Math.floor(value)))
      try {
        await (await terminalsClient()).request('terminal.resize', { sessionId, cols: cells(cols), rows: cells(rows) })
      } catch {
        // Dropped: the pane resizes again when it next lays out.
      }
    },

    async terminalStatus(sessionId: string): Promise<{ processAlive: boolean; suspended: boolean }> {
      return (await terminalsClient(sessionId)).request('terminal.status', { sessionId })
    },

    async listTerminals(): Promise<TerminalSessionSnapshot[]> {
      return (await (await terminalsClient()).request('terminal.list', {})).sessions
    },

    async suspendTerminal(sessionId: string): Promise<void> {
      await (await terminalsClient()).request('terminal.suspend', { sessionId })
    },

    /** End the session's process and forget it. */
    async closeTerminal(sessionId: string): Promise<void> {
      await (await terminalsClient()).request('terminal.close', { sessionId, commandId: randomId() })
    },

    async setTerminalReapExempt(sessionId: string, exempt: boolean): Promise<void> {
      await (await terminalsClient()).request('terminal.setReapExempt', { sessionId, exempt })
    },

    /** The machine's reaper policy: the idle-suspend threshold and how many recent terminals always run. */
    async configureTerminals(policy: { idleSuspendMs?: number; keepRecentAlive?: number }): Promise<void> {
      await (await terminalsClient()).request('terminal.configure', policy)
    },

    /**
     * A hover on a terminal agent's line: ask the Studio to read its pull
     * requests again. False for a session it cannot name yet (its checkout has not
     * resolved), so the caller may ask again later.
     */
    async refreshTerminalPullRequests(sessionId: string): Promise<boolean> {
      return (await (await terminalsClient()).request('terminal.refreshPullRequests', { sessionId })).asked
    },

    async takeUndeliveredPrompts(): Promise<TerminalPromptUndelivered[]> {
      return (await (await terminalsClient()).request('terminal.takeUndeliveredPrompts', {})).prompts
    },

    /** The pane parsed this many units of the output it was sent. Only a followed session's pane speaks. */
    ackTerminal,

    /**
     * Type into the session, after whatever this window typed into it before.
     * Answers false when Studio refused it or could not be reached; the reason is
     * logged, never thrown, since most writes are keystrokes nobody awaits.
     */
    writeTerminal(sessionId: string, data: string): Promise<boolean> {
      if (!data) return Promise.resolve(true)
      let writer = writers.get(sessionId)
      if (!writer) writers.set(sessionId, (writer = { id: randomId(), seq: 0, queue: Promise.resolve() }))
      const own = writer
      const done = own.queue.then(async () => {
        try {
          const client = await terminalsClient()
          for (const piece of terminalWritePieces(data)) {
            own.seq += 1
            await client.request('terminal.write', { sessionId, data: piece, writer: own.id, seq: own.seq })
          }
          return true
        } catch (error) {
          console.warn(`[terminals] typing into ${sessionId} failed:`, error instanceof Error ? error.message : error)
          return false
        }
      })
      own.queue = done
      return done
    },

    /**
     * Hear what changes among the sessions. `onResubscribed` is called whenever
     * the stream starts on a connection (the first included): what changed while
     * it was not subscribed is not replayed, so the caller asks for the list.
     */
    onTerminalSessionsDelta(listener: (delta: TerminalSessionsDelta) => void, onResubscribed?: () => void): () => void {
      return followPush('terminal.sessions', (payload) => listener(payload as TerminalSessionsDelta), onResubscribed)
    },

    /** A first message could not be typed into its agent: call `takeUndeliveredPrompts`. */
    onTerminalPromptUndelivered(listener: () => void): () => void {
      return followPush('terminal.promptUndelivered', () => listener())
    },

    /** Forget every stream and writer, and let go of the connection. */
    reset(): void {
      for (const follow of follows.values()) {
        if (follow.retry) clearTimeout(follow.retry)
        follow.stop?.()
        follow.release()
      }
      follows.clear()
      writers.clear()
      onConnectionOpen.clear()
      watching?.()
      watching = null
      connectionGeneration = 0
    },
  }
}

/** One Studio's terminals, over this window's connection to it. */
export type Terminals = Omit<ReturnType<typeof createTerminals>, 'reset'>

const windowTerminals = createTerminals(windowConnection)
// Every other environment's, by route, made on the first ask.
const elsewhere = new Map<string, ReturnType<typeof createTerminals>>()

/**
 * The terminals of the Studio a target names: another environment's, such as
 * a paired desktop's, over this window's connection to it; null for the
 * window's own.
 */
export function terminalsOn(target: EnvironmentTarget | null): Terminals {
  if (!target) return windowTerminals
  let terminals = elsewhere.get(target.route)
  if (!terminals) elsewhere.set(target.route, (terminals = createTerminals(environmentConnection(target))))
  return terminals
}

// The window's own Studio's terminals, which every pane of a chat on this
// computer (a WSL distribution's included, through `wsl.exe` here) reaches.
export const {
  onTerminalReplay,
  onTerminalData,
  onTerminalExit,
  onTerminalError,
  openTerminal,
  resumeTerminal,
  setTerminalVisible,
  resizeTerminal,
  terminalStatus,
  listTerminals,
  suspendTerminal,
  closeTerminal,
  setTerminalReapExempt,
  configureTerminals,
  refreshTerminalPullRequests,
  takeUndeliveredPrompts,
  ackTerminal,
  writeTerminal,
  onTerminalSessionsDelta,
  onTerminalPromptUndelivered,
} = windowTerminals

/** Forget every stream and writer, the window's and every other environment's (tests). */
export function resetTerminalsForTests(): void {
  windowTerminals.reset()
  for (const terminals of elsewhere.values()) terminals.reset()
  elsewhere.clear()
}

import {
  StudioError,
  connect,
  isStudioVersionFailure,
  presentStudioFailure,
  webSocketTransport,
  type StudioClient,
  type StudioClientState,
  type StudioWebSocketConstructor,
} from '../../../../packages/client-runtime/src/public'
import type { StudioCapability } from '../../../../packages/studio-protocol/src/public'
import {
  formatEnvironmentRoute,
  isEnvironmentRoute,
  parseEnvironmentRoute,
} from '../../../../packages/studio-protocol/src/environment'
import type { ElectronApi } from '../../../shared/electron-api'
import type { EnvironmentEntry } from '../../../shared/environments'
import { routeStudioClient } from '../../../shared/machine-studio-client'
import { noteServerTerminals } from './serverTerminals'
import {
  OTHER_MACHINE_HEARTBEAT,
  watchWindowStudio,
  windowHasStudio,
  windowStudioClient,
  windowStudioState,
} from './windowStudioClient'
import { copy } from '../../../shared/copy'
import { onWindowVisibilityChange } from '../utils/windowActivity'
import { randomId } from '../../../shared/random-id'

// This window's own client of each other environment's Studio:
// the protocol every
// client speaks, through the shared client runtime, one connection per route
// (`tailnet:<pairing>` for a paired desktop, `ssh:<machine>` for an SSH
// machine's server). Opened on the first ask and closed once it has sat idle,
// since a machine allows a window a handful of sockets. Main answers each
// route's ticket, and the rest is the same for every route, except for how a
// WSL distribution's paths are spelled (below).
//
// The credential is never the window's. Before each connection, reconnects
// included, it asks main for a ticket (`environmentsTicket`): main buys one
// (with the device token it keeps for a paired desktop, over its owner
// connection for an SSH machine), good once, for thirty seconds, from this
// window's origin only. The ticket goes straight into the one connection that
// spends it and is held nowhere else.
//
// A route that machine no longer admits closes this client: its server closes
// the socket, and the next ticket is refused `unauthorized`, which parks the
// client; a parked credential is closed here, not kept. A route the
// environment list no longer holds (a pairing forgotten, an SSH machine
// removed) closes it too, the moment the list says so.
//
// The window's own Studio is an environment like any other, by the `local`
// route: asked and held here as every other is, over the client the window
// already has to it (`windowStudioClient`), which needs no ticket and which
// nothing here closes.
//
// A WSL distribution's Studio speaks plain Linux paths, while this computer's
// records name its folders by its share (`\\wsl.localhost\<distro>\…`) or a
// drive it mounts (`D:\…`). Every client of one that is handed out here, held
// or fresh, is respelled at its edge (`machine-studio-client.ts`), as main's
// and the gateway's are, so no caller respells by hand.

type EnvironmentApi = Pick<ElectronApi, 'environmentsTicket'> &
  Partial<Pick<ElectronApi, 'environmentsList' | 'onEnvironmentsChanged' | 'onComputerWoke' | 'studioWindowTicket'>>

/** The window's own Studio's route: the client the window already holds to it. */
export const WINDOW_STUDIO_ROUTE = 'local'

/** An environment as the window asks it: the route it is reached by, and what it is called in words. */
export type EnvironmentTarget = { route: string; name: string }

/** A paired machine as the window knows it: its pairing here, and what it is called. */
export type PairedMachine = { id: string; machineName: string }

/** The route a paired machine is reached by, as the environments bridge names it. */
export function pairedRoute(connectionId: string): string {
  return formatEnvironmentRoute({ kind: 'tailnet', connection: connectionId })
}

/** The pairing a route reaches a paired desktop by; null for any other route, or none. */
export function pairedConnectionOf(route: string | null): string | null {
  const parsed = route ? parseEnvironmentRoute(route) : null
  return parsed?.kind === 'tailnet' ? parsed.connection : null
}

/** Whether a route reaches its environment over the tailnet: a paired desktop's, which is gone while this device is off it. */
export function reachedOverTailnet(route: string): boolean {
  return pairedConnectionOf(route) !== null
}

/** A paired machine, as the environment this window asks. */
export function pairedTarget(machine: PairedMachine): EnvironmentTarget {
  return { route: pairedRoute(machine.id), name: machine.machineName }
}

/**
 * Whether this page reaches other environments' Studios itself: a desktop
 * window does; a web tab, or a test harness without the bridge, does not, and
 * asks nothing.
 */
export function environmentStudioAvailable(): boolean {
  if (typeof window === 'undefined' || !window.api) return false
  return typeof window.api.environmentsTicket === 'function' || setups.get(window.api)?.connect !== undefined
}

/**
 * Whether this page reaches a route's Studio: the window's own wherever the
 * page has one (a desktop window, a web tab), every other only where
 * `environmentStudioAvailable` says.
 */
export function environmentRouteAvailable(route: string): boolean {
  if (route === WINDOW_STUDIO_ROUTE && (windowHasStudio() || environmentStudioAvailable())) return true
  return environmentStudioAvailable()
}

/** Whether this page follows any environment's chats: its own Studio's at least, wherever it has one. */
export function chatSourcesAvailable(): boolean {
  return environmentRouteAvailable(WINDOW_STUDIO_ROUTE)
}

/** How long a route's connection is kept with nothing asked of it. */
const IDLE_CLOSE_MS = 5 * 60_000
/** How long one ask waits for an answer, unless it says otherwise. */
const ASK_TIMEOUT_MS = 15_000

type Held = {
  opening: Promise<StudioClient>
  /** The client that `opening` brought, once it has. */
  client: StudioClient | null
  idle: ReturnType<typeof setTimeout> | null
  asking: number
  /** Holds on the connection (an open board, a chat on screen): it is not closed for idling while any lasts. */
  holds: number
  /** Who hears the connection's state as it moves. */
  states: Set<(state: StudioClientState) => void>
  /** Let the connection go: closed, or, for the window's own, only no longer heard. */
  end: () => void
}

type Registry = {
  held: Map<string, Held>
  /** Stops hearing the environment list; set once the first client is made. */
  unwatch: (() => void) | null
  /** Whether what makes a waiting connection try again is heard yet; from the first client on. */
  watchesWakes: boolean
  /** The routes that the environment list last said are answering. */
  answering: Set<string>
}

const registries = new WeakMap<object, Registry>()

/** How the clients one api makes are made, beyond the ticket (tests). */
type EnvironmentStudioSetup = {
  /** A WebSocket other than the global one. */
  WebSocket?: StudioWebSocketConstructor
  /**
   * A client of its own for each route, in place of a connection (a test's
   * double), told how to say its state moved as a connection's would.
   */
  connect?: (route: string, onState: (state: StudioClientState) => void) => Promise<StudioClient>
}

const setups = new WeakMap<object, EnvironmentStudioSetup>()

/** Say how the clients this api makes are made (tests). */
export function configureEnvironmentStudio(api: object, setup: EnvironmentStudioSetup): void {
  setups.set(api, setup)
}

function registryOf(api: EnvironmentApi): Registry {
  let registry = registries.get(api)
  if (!registry)
    registries.set(api, (registry = { held: new Map(), unwatch: null, watchesWakes: false, answering: new Set() }))
  return registry
}

function close(api: EnvironmentApi, route: string): void {
  const registry = registries.get(api)
  const entry = registry?.held.get(route)
  if (!registry || !entry) return
  registry.held.delete(route)
  if (entry.idle) clearTimeout(entry.idle)
  entry.end()
}

/** Close a route's connection from this window, if one is open. */
export function closeEnvironmentStudio(route: string, api: EnvironmentApi = window.api): void {
  close(api, route)
}

/** Close every route's connection from this window. */
export function closeEnvironmentStudios(api: EnvironmentApi = window.api): void {
  const registry = registries.get(api)
  if (!registry) return
  for (const route of [...registry.held.keys()]) close(api, route)
}

/** Whether an environment list still holds a route. */
function listsRoute(entries: readonly EnvironmentEntry[], route: string): boolean {
  return entries.some((entry) =>
    entry.routes.some((known) => isEnvironmentRoute(known) && formatEnvironmentRoute(known) === route),
  )
}

/** Every route of the environments that answer now. */
function answeringRoutes(entries: readonly EnvironmentEntry[]): Set<string> {
  return new Set(
    entries
      .filter((entry) => entry.connection.state === 'up')
      .flatMap((entry) => entry.routes.filter(isEnvironmentRoute).map(formatEnvironmentRoute)),
  )
}

// Routes that the window reaches and the list leaves out on purpose, each with
// the listed route that leads to it: the computer of a paired desktop's agents.
const unlisted = new Map<string, string>()

/**
 * Keep the connection of a route that the environment list leaves out, for as
 * long as the list holds `through`, the route of the desktop that carries it.
 * Returns what ends that.
 */
export function keepUnlistedRoute(route: string, through: string): () => void {
  unlisted.set(route, through)
  return () => unlisted.delete(route)
}

const wakeListeners = new Set<(route: string | null) => void>()

/**
 * Hear each time that the window is asked to try its machines again: one
 * route, or every one (null). For what has no connection to wake, because
 * its first one was never made. Returns the unsubscriber.
 */
export function onEnvironmentStudioWake(listener: (route: string | null) => void): () => void {
  wakeListeners.add(listener)
  return () => wakeListeners.delete(listener)
}

/**
 * Try a route's connection again now, with what a paired desktop carries on
 * its own, or every route's with none named: one that waits between tries
 * goes at once, and one that is open is asked whether it still answers.
 */
export function wakeEnvironmentStudio(route: string | null = null, api: EnvironmentApi = window.api): void {
  for (const [held, entry] of registries.get(api)?.held ?? [])
    if (route === null || held === route || carriedBy(held, route)) wakeHeld(entry)
  for (const listener of [...wakeListeners]) listener(route)
}

/** Whether a route goes through the paired desktop that another route reaches. */
function carriedBy(route: string, desktop: string): boolean {
  const parsed = parseEnvironmentRoute(route)
  return parsed?.kind === 'relay' && parsed.via === pairedConnectionOf(desktop)
}

function wakeHeld(entry: Held, onlyIfAway = false): void {
  entry.opening.then(
    (client) => {
      if (!onlyIfAway || client.state !== 'open') client.wake()
    },
    () => undefined,
  )
}

/**
 * Wake every connection when the person is back at the window or the computer
 * wakes. The client hears the page's own events, but on macOS a page is not
 * told that its window was hidden or that the screen was locked.
 */
function watchWakes(api: EnvironmentApi, registry: Registry): void {
  if (registry.watchesWakes) return
  registry.watchesWakes = true
  const wake = (): void => wakeEnvironmentStudio(null, api)
  onWindowVisibilityChange((visible) => {
    if (visible) wake()
  })
  api.onComputerWoke?.(wake)
}

/**
 * Close the connections of routes the environment list no longer holds, and
 * wake one whose machine the list says is answering again: this desktop
 * noticed it before the window's own next try.
 */
function watchRoutes(api: EnvironmentApi, registry: Registry): void {
  if (registry.unwatch || !api.onEnvironmentsChanged || !api.environmentsList) return
  const list = api.environmentsList.bind(api)
  registry.unwatch = api.onEnvironmentsChanged(() => {
    if (registry.held.size === 0) return
    void list().then(
      (entries) => {
        for (const route of [...registry.held.keys()]) {
          if (listsRoute(entries, route) || listsRoute(entries, unlisted.get(route) ?? '')) continue
          close(api, route)
        }
        const answering = answeringRoutes(entries)
        for (const [route, entry] of registry.held) {
          const reached = answering.has(route) ? route : (unlisted.get(route) ?? route)
          if (answering.has(reached) && !registry.answering.has(reached)) wakeHeld(entry, true)
        }
        registry.answering = answering
      },
      () => undefined,
    )
  })
}

/** Each route's clock as its connection last said it, for a time still on screen once the connection is gone. */
const clockOffsets = new Map<string, number>()

/**
 * How far the clock of the machine that a route reaches is ahead of this
 * computer's, in ms: a time that its Studio stamped is counted from
 * `Date.now()` plus this. 0 where it is not known.
 */
export function environmentClockOffset(route: string, api: EnvironmentApi = window.api): number {
  const client = registries.get(api)?.held.get(route)?.client
  if (client) clockOffsets.set(route, client.clockOffset())
  return clockOffsets.get(route) ?? 0
}

/** When each route's connection last dropped, while it is being made again. */
const droppedAt = new Map<string, number>()

/**
 * Put a drop and its return in the window's log. A chat says nothing of a
 * short drop (`useLasting.ts`), so the log is where one is seen afterwards:
 * how often a machine drops, and how long it takes to come back.
 */
function noteConnectionState(route: string, state: StudioClientState, error?: StudioError): void {
  const since = droppedAt.get(route)
  if (state === 'open') {
    if (since === undefined) return
    droppedAt.delete(route)
    console.info(`[connection] ${route} is connected again after ${Date.now() - since} ms.`)
    return
  }
  if (state === 'closed') {
    droppedAt.delete(route)
    return
  }
  if (since !== undefined) return
  droppedAt.set(route, Date.now())
  const why = error ? ` (${error.code}: ${error.message})` : ''
  console.info(`[connection] ${route} dropped and is ${state === 'parked' ? 'parked' : 'reconnecting'}${why}.`)
}

/** A new client of another machine's Studio, made the way this api makes them, with `onState` told how it moves. */
function dial(
  api: EnvironmentApi,
  route: string,
  onState: (state: StudioClientState, error?: StudioError) => void,
): Promise<StudioClient> {
  return connection(api, route, onState).then((client) => windowClientOf(client, route))
}

/**
 * The client the window's callers read: a WSL distribution's with its paths
 * spelled as this computer spells them, any other as it is. (An SSH
 * machine's callers here still speak its plain paths.)
 */
function windowClientOf(client: StudioClient, route: string): StudioClient {
  return parseEnvironmentRoute(route)?.kind === 'wsl' ? routeStudioClient(client, route) : client
}

/** The connection itself, as it is made. */
function connection(
  api: EnvironmentApi,
  route: string,
  onState: (state: StudioClientState, error?: StudioError) => void,
): Promise<StudioClient> {
  const setup = setups.get(api) ?? {}
  if (setup.connect) return setup.connect(route, onState)
  const WebSocket = setup.WebSocket
  return connect({
    client: { name: copy.studio.environmentStudio.buildDogWindow },
    transport: webSocketTransport({
      // Asked afresh for every connection and handed straight to it.
      ticket: async () => {
        const ticket = await api.environmentsTicket(route)
        if (!ticket.ok) throw new StudioError(ticket.code, ticket.message)
        return { url: ticket.url, token: ticket.token }
      },
      ...(WebSocket ? { WebSocket } : {}),
    }),
    reconnect: { initialDelayMs: 500, maxDelayMs: 30_000 },
    // This computer being offline says so only of a machine across the network. A WSL
    // distribution, a container and an SSH machine's tunnel all answer on this computer.
    parkWhenOffline: reachedOverTailnet(route) || parseEnvironmentRoute(route)?.kind === 'relay',
    heartbeat: OTHER_MACHINE_HEARTBEAT,
    measureClock: true,
    onStateChange: onState,
  })
}

function open(api: EnvironmentApi, route: string): Held {
  const registry = registryOf(api)
  const known = registry.held.get(route)
  if (known) return known
  watchRoutes(api, registry)
  watchWakes(api, registry)
  const setup = setups.get(api) ?? {}
  const states = new Set<(state: StudioClientState) => void>()
  const tell = (state: StudioClientState): void => {
    for (const listener of [...states]) listener(state)
  }
  // The window's own Studio: the client the window holds, its state heard as it moves.
  let unwatchWindow: (() => void) | null = null
  const ownStudio = (): Promise<StudioClient> => {
    const windowApi = api as Pick<ElectronApi, 'studioWindowTicket'>
    unwatchWindow = watchWindowStudio(windowApi, () => {
      const state = windowStudioState(windowApi)
      if (state !== 'connecting') tell(state === 'unavailable' ? 'closed' : state)
    })
    return windowStudioClient(windowApi)
  }
  // Its server may have been updated while the connection was down, so it is read on every connect.
  const noteWhatItRuns = (): void => {
    void opening.then(
      (client) => noteServerTerminals(route, client),
      () => undefined,
    )
  }
  const opening: Promise<StudioClient> =
    !setup.connect && route === WINDOW_STUDIO_ROUTE
      ? ownStudio()
      : dial(api, route, (state, error) => {
          noteConnectionState(route, state, error)
          if (state === 'open') noteWhatItRuns()
          tell(state)
          // Parked on its credential: the route is gone there. Nothing to wait for.
          if (state === 'parked' && error && error.code !== 'offline' && registry.held.get(route) === entry)
            close(api, route)
        })
  const end = (): void => {
    if (unwatchWindow) {
      // The window's own client is the window's, kept while the window lives.
      unwatchWindow()
      unwatchWindow = null
      return
    }
    opening.then(
      (client) => client.close(),
      () => undefined,
    )
  }
  const entry: Held = { opening, client: null, idle: null, asking: 0, holds: 0, states, end }
  registry.held.set(route, entry)
  const forget = () => {
    if (registry.held.get(route) === entry) close(api, route)
  }
  opening.then((client) => {
    entry.client = client
    client.closed.then(forget, forget)
  }, forget)
  noteWhatItRuns()
  return entry
}

/**
 * An ask that the environment's Studio did not answer in time. What it asked
 * may still be carried out there, which a caller tells apart from a machine
 * that was never reached.
 */
class UnansweredError extends StudioError {}

/**
 * Ask an environment's Studio something on this window's connection to it,
 * opened now if there is none. Rejects with a `StudioError`: `outdated` for a
 * machine from before the protocol, `unauthorized` for a route it no longer
 * admits, `unavailable` for one that did not answer in time, or the refusal
 * it gave.
 */
export async function withEnvironmentStudio<T>(
  target: EnvironmentTarget,
  work: (client: StudioClient) => Promise<T>,
  options: {
    timeoutMs?: number
    api?: EnvironmentApi
    /**
     * Refused at once, nothing asked, unless the connection is open now: a
     * change the person waits on, which the client would otherwise hold
     * and carry out on the next connect, after the ask has said it failed.
     */
    onlyWhenConnected?: boolean
    /**
     * Asked on a connection of its own, which is closed afterwards. A retry
     * of an ask that the held connection did not answer uses it, because
     * that connection may still be stuck. The window's own Studio has no
     * other connection, so there it is the held one.
     */
    fresh?: boolean
  } = {},
): Promise<T> {
  const api = options.api ?? window.api
  if (options.fresh && (setups.get(api)?.connect || target.route !== WINDOW_STUDIO_ROUTE)) {
    const opening = dial(api, target.route, () => undefined)
    try {
      return await askWithin(target, opening, work, options)
    } finally {
      opening.then(
        (client) => client.close(),
        () => undefined,
      )
    }
  }
  const entry = use(api, target.route)
  entry.asking += 1
  try {
    return await askWithin(target, entry.opening, work, options)
  } finally {
    entry.asking -= 1
    settle(api, target.route, entry)
  }
}

/** One ask on a connection that may still be opening, given up on after its time. */
async function askWithin<T>(
  target: EnvironmentTarget,
  opening: Promise<StudioClient>,
  work: (client: StudioClient) => Promise<T>,
  options: { timeoutMs?: number; onlyWhenConnected?: boolean },
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  // An ask answered "did not answer in time" is over: its work never starts
  // afterwards, when a connection that took that long opens at last.
  let over = false
  let started = false
  const away = () => new StudioError('unavailable', copy.studio.environmentStudio.isNotConnected(target.name))
  const unanswered = () =>
    new UnansweredError('unavailable', copy.studio.environmentStudio.didNotAnswerInTime(target.name))
  try {
    return await Promise.race([
      opening.then((client) => {
        if (over) throw unanswered()
        if (options.onlyWhenConnected && client.state !== 'open') throw away()
        started = true
        return work(client)
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          over = true
          // Never connected in that time, a connected-only ask asked nothing.
          reject(options.onlyWhenConnected && !started ? away() : unanswered())
        }, options.timeoutMs ?? ASK_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** The connection, opened now if there is none, kept from closing for idling while it is used. */
function use(api: EnvironmentApi, route: string): Held {
  const entry = open(api, route)
  if (entry.idle) clearTimeout(entry.idle)
  entry.idle = null
  return entry
}

/** Close it after the idle wait, once nothing asks of it or holds it. */
function settle(api: EnvironmentApi, route: string, entry: Held): void {
  const registry = registries.get(api)
  if (entry.asking > 0 || entry.holds > 0 || registry?.held.get(route) !== entry) return
  if (entry.idle) clearTimeout(entry.idle)
  entry.idle = setTimeout(() => {
    if (registry.held.get(route) === entry && entry.asking === 0 && entry.holds === 0) close(api, route)
  }, IDLE_CLOSE_MS)
}

/** One way to ask an environment's Studio something: the window's connection to it, or a source's held client. */
export type EnvironmentAsk = <T>(work: (client: StudioClient) => Promise<T>) => Promise<T>

/** A route's connection kept open while something here needs it (a board or a chat on screen). */
export type EnvironmentHold = {
  /** The connection, once open. Rejects as an ask does. */
  client: Promise<StudioClient>
  /** The connection's state as it moves: `reconnecting` after a drop, `open` once it is back. */
  onState(listener: (state: StudioClientState) => void): () => void
  /** Done with it: it closes once nothing else holds or asks of it, after the idle wait. */
  release(): void
}

/** Keep a route's connection open, opening it now if there is none, until released. */
export function holdEnvironmentStudio(
  target: EnvironmentTarget,
  options: { api?: EnvironmentApi } = {},
): EnvironmentHold {
  const api = options.api ?? window.api
  const entry = use(api, target.route)
  entry.holds += 1
  const listeners = new Set<(state: StudioClientState) => void>()
  let released = false
  return {
    client: entry.opening,
    onState(listener) {
      listeners.add(listener)
      entry.states.add(listener)
      return () => {
        listeners.delete(listener)
        entry.states.delete(listener)
      }
    },
    release() {
      if (released) return
      released = true
      for (const listener of listeners) entry.states.delete(listener)
      entry.holds -= 1
      settle(api, target.route, entry)
    },
  }
}

/** How long to wait before an environment that did not answer is asked again. */
const FOLLOW_RETRY_MS = 15_000

/**
 * Follow a push topic on a route for as long as it is wanted, and again after
 * its connection was lost for good. `follow` subscribes on the client and
 * answers what ends it. The hold tells it each time that the connection moves.
 */
export function followEnvironmentStudio(
  target: EnvironmentTarget,
  follow: (client: StudioClient, hold: EnvironmentHold) => () => void,
): () => void {
  let live = true
  let stop: (() => void) | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  const start = (): void => {
    const hold = holdEnvironmentStudio(target)
    let unfollow: (() => void) | null = null
    let over = false
    const end = (): void => {
      if (over) return
      over = true
      unfollow?.()
      hold.release()
    }
    stop = end
    const lost = (): void => {
      if (over) return
      end()
      if (live) retry = setTimeout(start, FOLLOW_RETRY_MS)
    }
    hold.client.then((client) => {
      if (over) return
      unfollow = follow(client, hold)
      void client.closed.then(lost, lost)
    }, lost)
  }
  start()
  return () => {
    live = false
    clearTimeout(retry)
    stop?.()
  }
}

/** Words for a machine whose Studio is from before the protocol. */
export function environmentStudioOutdated(name: string): string {
  return copy.studio.environmentStudio.updateBuildDogOnToUse(name)
}

/**
 * Why an environment did not answer, in the kinds a caller tells apart.
 * `outdated` is that machine's Studio behind this window; `incompatible` a
 * protocol mismatch where it is not, or not known to be (this app behind it),
 * whose words say which side to update.
 */
export type EnvironmentRefusal = {
  kind: 'outdated' | 'incompatible' | 'unauthorized' | 'unavailable' | 'refused'
  /** The refusal's own code, for a caller that names it. */
  code: string
  message: string
}

/**
 * A failed ask, read (`presentStudioFailure`): an older Studio, an older app,
 * a route it refuses, a machine away, or a refusal of what was asked.
 */
export function environmentRefusal(target: { name: string }, error: unknown): EnvironmentRefusal {
  const code = error instanceof StudioError ? error.code : 'unavailable'
  const failure = presentStudioFailure(error)
  const message =
    isStudioVersionFailure(failure.kind) || (error instanceof Error && error.message)
      ? failure.message
      : copy.studio.environmentStudio.couldNotAnswer(target.name)
  switch (failure.kind) {
    case 'server-outdated':
      // A version refusal says so in the Studio's words; an older Studio
      // without the method or capability asked, in words about that machine.
      return {
        kind: 'outdated',
        code,
        message: code === 'unsupported_protocol_version' ? message : environmentStudioOutdated(target.name),
      }
    case 'client-outdated':
    case 'incompatible':
      return { kind: 'incompatible', code, message }
    case 'unauthorized':
    case 'forbidden':
      return { kind: 'unauthorized', code, message }
    default:
      // A machine away is said `unavailable` here too, by the ticket that could not be bought.
      return {
        kind: failure.kind === 'connection' || code === 'unavailable' ? 'unavailable' : 'refused',
        code,
        message,
      }
  }
}

/**
 * An ask's answer, or its refusal in words: what the window's callers read.
 * `unanswered` marks an ask that went and was not answered in time.
 */
export type EnvironmentAnswer<T> =
  { ok: true; value: T } | { ok: false; code: string; message: string; unanswered?: true }

/**
 * One ask of an environment's Studio, held to a capability its welcome must
 * name: a machine whose Studio does not serve it, or that has no Studio yet,
 * is told to update, in words about what was asked. Any other refusal comes
 * back with that machine's code and words. Never throws.
 */
export async function askEnvironment<T>(
  target: EnvironmentTarget,
  capability: StudioCapability | null,
  unsupported: (name: string) => { code: string; message: string },
  work: (client: StudioClient) => Promise<T>,
  options: { timeoutMs?: number; api?: EnvironmentApi; onlyWhenConnected?: boolean; fresh?: boolean } = {},
): Promise<EnvironmentAnswer<T>> {
  try {
    const value = await withEnvironmentStudio(
      target,
      async (client) => {
        if (capability && !client.supports(capability)) throw new StudioError('outdated', '')
        return work(client)
      },
      options,
    )
    return { ok: true, value }
  } catch (error) {
    const refused = environmentRefusal(target, error)
    return refused.kind === 'outdated'
      ? { ok: false, ...unsupported(target.name) }
      : {
          ok: false,
          code: refused.code,
          message: refused.message,
          ...(error instanceof UnansweredError ? { unanswered: true as const } : {}),
        }
  }
}

/** A command id for one change asked of another environment: a retry of the ask is the same change there. */
export function environmentCommandId(): string {
  return randomId()
}

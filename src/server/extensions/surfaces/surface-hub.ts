import { errorMessage } from '../../../shared/errors'
import { randomUUID } from 'node:crypto'

import {
  STUDIO_SURFACE_LIMITS,
  parseStudioSurfaceDown,
  type StudioSurfacePanelRef,
  type StudioSurfacePush,
  type StudioSurfaceSecret,
  type StudioSurfaceUp,
} from '../../../../packages/studio-protocol/src/surfaces'
import type { ExtensionInvoker } from '../../../main/module-host/extension-invocation'
import { copy } from '../../../shared/copy'
import type { WorkerSurfaceCall, WorkerSurfaceEvents } from '../workers/worker-manager'
import type { WorkerSurfaceInvoker } from '../workers/worker-protocol'

// The viewers of every extension's surface panels on one Studio server,
// between the clients' `surfaces.panel` subscriptions and the workers that
// own the panels (worker-manager.ts).
//
// A subscription is the client's and lasts until the client lets it go or
// its connection ends. Under it the hub keeps one viewer of the panel at a
// time, with an id that the hub made and never uses again. The hub ends a
// viewer and makes a new one in its place when the panel ends it (a layout
// past what a reader holds, a send that failed), when the client cannot keep
// up, and when the worker starts again. The new viewer's first envelope is
// the surface's snapshot, which the client's reader takes as a fresh start,
// so the client's subscription never changes from where it stands.
//
// Everything a worker sends is measured before it is read and read before
// it goes out. An action names a viewer id, and one that is not this
// connection's current viewer is dropped without an answer: the snapshot
// under the new id has already started the client's numbers again. Who acts
// is built from the connection's grant for each action, never from what the
// client says. A viewer's actions go to the worker one at a time, each once
// the one before it was answered, so that the deadline of a call belongs to
// one handler.

/** Who a connection is, as the panel and as the extension's host calls see it, built from its grant now. */
export type SurfaceInvokers = { surface: WorkerSurfaceInvoker; extension: ExtensionInvoker }

/** The workers, as the hub reaches them. */
export type SurfaceWorkerPort = {
  surfaceStanding(extensionId: string, panelId: string): 'absent' | 'undeclared' | 'declared'
  surfaceCall(extensionId: string, call: WorkerSurfaceCall, invoker: ExtensionInvoker): Promise<void>
  surfaceLeave(extensionId: string, panelId: string, viewerId: string): void
}

/** What waits to go out to a client: for one subscription, and on its whole connection with the connection's bounds. */
export type SurfaceBacklog = {
  frames: number
  bytes: number
  connection: { frames: number; bytes: number; maxFrames: number; maxBytes: number }
}

/** One client's subscription, as its connection hands it over. */
export type SurfaceSubscriber = {
  connectionId: string
  params: StudioSurfacePanelRef
  /** Who the connection is now; null once its grant is gone. */
  invokers(): SurfaceInvokers | null
  /** One push to the client. */
  push(payload: StudioSurfacePush): void
  /** What waits to go out to the client. */
  backlog(): SurfaceBacklog
  /** Drop what waits to go out for this subscription. */
  dropBacklog(): void
}

export type SurfaceOpenOutcome =
  { ok: true; close(): void } | { ok: false; code: 'busy' | 'not_found'; message: string }

export type SurfaceSecretOutcome = { ok: true } | { ok: false; message: string }

/** The panel that a viewer views, for the audit of its actions. */
export type SurfacePanelOfViewer = { extensionId: string; panelId: string; workspaceId: string | null }

export type SurfacePanelHub = {
  /** A client subscribes to a panel. */
  open(subscriber: SurfaceSubscriber): SurfaceOpenOutcome
  /**
   * One action from a client's viewer; dropped unless it is that connection's
   * current viewer. Who acts is read from the subscriber when the action
   * reaches the worker, not when it arrived.
   */
  act(connectionId: string, viewerId: string, up: StudioSurfaceUp): void
  /** The client opened the panel again with new `args`. */
  reopen(connectionId: string, viewerId: string, args: unknown, invokers: SurfaceInvokers): void
  /**
   * Save what the person typed in a SecretField of this viewer's panel into
   * its extension's own secrets, or say why it was not, in a sentence for them.
   */
  saveSecret(
    connectionId: string,
    viewerId: string,
    secret: StudioSurfaceSecret,
    invoker: ExtensionInvoker,
  ): Promise<SurfaceSecretOutcome>
  /** The panel that this connection's viewer views now or lately; null for one that it never had. */
  panelOf(connectionId: string, viewerId: string): SurfacePanelOfViewer | null
  /** What the workers tell the hub. */
  readonly workers: WorkerSurfaceEvents
}

/** How many viewer ids of one subscription a `surfaces.reopen` may still name: the current one and a few before it. */
const RECENT_VIEWERS = 4
/**
 * A panel that ends its own viewer more often than this in `RESTART_WINDOW_MS`
 * is stopped rather than looped. Only the panel's own closes count: a viewer
 * that the hub swapped for a slow client, and a worker that started again, are
 * not the panel's doing. The subscription starts again once the window has
 * passed, or when the person asks (the client subscribes afresh).
 */
const RESTARTS_IN_WINDOW = 8
const RESTART_WINDOW_MS = 60_000
/** How often a viewer that was swapped for a slow client looks again for room on its connection. */
const ROOM_RETRY_MS = 1_000

type Waiting = { viewer: string; up: StudioSurfaceUp }

type Subscription = {
  subscriber: SurfaceSubscriber
  extensionId: string
  panelId: string
  workspaceId: string | null
  args: unknown
  /** The viewer that the panel sends to now; null while none is subscribed. */
  viewer: string | null
  recent: string[]
  /** When the panel ended its own viewer, within the restart window. */
  closes: number[]
  /** The viewer's actions waiting for the one before them to be answered. */
  waiting: Waiting[]
  acting: boolean
  /** A timer that will start the subscription again: after the restart window, or once its connection has room. */
  cancelTimer: (() => void) | null
  closed: boolean
}

function messageOf(error: unknown): string {
  const text = errorMessage(error)
  return text.length > STUDIO_SURFACE_LIMITS.refusalChars
    ? `${text.slice(0, STUDIO_SURFACE_LIMITS.refusalChars - 1)}…`
    : text
}

function defaultTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref?.()
  return () => clearTimeout(timer)
}

export function createSurfacePanelHub(options: {
  workers: () => SurfaceWorkerPort | null
  /**
   * Whether a workspace is one of this server's. A subscription names its
   * workspace, and the panel keeps a model for each one that it is opened
   * in, so an id that names no workspace is refused: the panel's models are
   * then bounded by the server's workspaces. Absent, every id is taken.
   */
  workspaceExists?: (workspaceId: string) => boolean
  /**
   * Whether the extension installed here declares `panelId` as a panel that
   * draws its own page (`"ui": "html"`), which a client draws in a frame and
   * never as a surface panel. Such a panel is refused with a sentence that says so, not one
   * that says the extension has no such panel.
   */
  drawsOwnPage?: (extensionId: string, panelId: string) => boolean
  /** Keeps a SecretField's value in an extension's own secrets, once the host's gate lets it. */
  keepSecret?: (
    extensionId: string,
    secret: StudioSurfaceSecret,
    invoker: ExtensionInvoker,
  ) => Promise<SurfaceSecretOutcome>
  log?: (message: string) => void
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}): SurfacePanelHub {
  const subscriptions = new Set<Subscription>()
  const viewers = new Map<string, Subscription>()
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? defaultTimer
  const surfaces = copy.server.extensions.surfaces

  function call(sub: Subscription, made: WorkerSurfaceCall, invoker: ExtensionInvoker): Promise<void> {
    const port = options.workers()
    if (!port) return Promise.reject(new Error(surfaces.notInstalled))
    return port.surfaceCall(sub.extensionId, made, invoker)
  }

  function leave(sub: Subscription, viewer: string): void {
    options.workers()?.surfaceLeave(sub.extensionId, sub.panelId, viewer)
  }

  function unavailable(sub: Subscription, message: string): void {
    if (!sub.closed) sub.subscriber.push({ type: 'unavailable', message })
  }

  function clearTimer(sub: Subscription): void {
    sub.cancelTimer?.()
    sub.cancelTimer = null
  }

  /** The current viewer goes: the worker forgets it, its waiting actions with it, and anything that it sends after is dropped. */
  function endViewer(sub: Subscription, tellWorker: boolean): void {
    const viewer = sub.viewer
    sub.waiting = []
    if (viewer === null) return
    sub.viewer = null
    viewers.delete(viewer)
    if (tellWorker) leave(sub, viewer)
  }

  /** A new viewer for the subscription, under an id never used before: the panel sends it a snapshot. */
  function start(sub: Subscription): void {
    if (sub.closed || sub.viewer !== null || sub.cancelTimer !== null) return
    const invokers = sub.subscriber.invokers()
    if (!invokers) return
    const id = randomUUID()
    sub.viewer = id
    sub.recent = [id, ...sub.recent].slice(0, RECENT_VIEWERS)
    viewers.set(id, sub)
    const viewer = {
      id,
      workspaceId: sub.workspaceId,
      ...(sub.subscriber.params.agentId === undefined ? {} : { agentId: sub.subscriber.params.agentId }),
      ...(sub.args === undefined ? {} : { args: sub.args }),
      invoker: invokers.surface,
    }
    call(sub, { kind: 'surface-subscribe', panel: sub.panelId, viewer }, invokers.extension).then(
      () => {
        // Ended or swapped while the worker subscribed it: the worker may hold it now, so it is told again.
        if (sub.viewer !== id) leave(sub, id)
      },
      (error: unknown) => {
        // A worker that stopped holds nothing, and says why itself (`stopped`); its viewers subscribe again when it runs.
        const stopped = (error as { code?: unknown }).code === 'worker_stopped'
        if (sub.viewer !== id) {
          if (!stopped) leave(sub, id)
          return
        }
        // A call that timed out may have left the viewer in the worker.
        endViewer(sub, !stopped)
        if (!stopped) unavailable(sub, messageOf(error))
      },
    )
  }

  /** What the panel sent cannot go to the client: the viewer ends, and the subscription waits for the worker to start again. */
  function refuseViewer(sub: Subscription, message: string, why: string): void {
    options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId}: ${why}`)
    endViewer(sub, true)
    unavailable(sub, message)
  }

  /** Whether a fresh snapshot would leave the connection well inside its own bounds. */
  function roomFor(sub: Subscription): boolean {
    const { connection } = sub.subscriber.backlog()
    return (
      connection.frames < connection.maxFrames / 2 &&
      connection.bytes + STUDIO_SURFACE_LIMITS.downBytes <= connection.maxBytes / 2
    )
  }

  /**
   * The client fell behind: what waits for this subscription is dropped and
   * its viewer swapped for a new one, whose snapshot replaces it. When the
   * connection as a whole is still full, the new viewer waits for room, so
   * that the panel never pushes the connection past its own bounds, where it
   * would make the client resync every chat that it follows.
   */
  function swapSlowViewer(sub: Subscription): void {
    endViewer(sub, true)
    sub.subscriber.dropBacklog()
    let told = false
    const tryStart = (): void => {
      sub.cancelTimer = null
      if (sub.closed) return
      if (roomFor(sub)) return start(sub)
      // The client is told why the panel stopped answering, so its presses do not go to a viewer that is gone.
      if (!told) unavailable(sub, surfaces.catchingUp)
      told = true
      sub.cancelTimer = setTimer(tryStart, ROOM_RETRY_MS)
    }
    tryStart()
  }

  /** The viewer's next action goes to the worker once the one before it was answered. */
  function pump(sub: Subscription): void {
    if (sub.acting || sub.closed) return
    const next = sub.waiting.shift()
    if (!next) return
    // Who acts is who the connection is now: a grant that changed while the action waited is the one that counts,
    // and one that is gone takes what waits with it.
    const invokers = next.viewer === sub.viewer ? sub.subscriber.invokers() : null
    if (!invokers) {
      sub.waiting = []
      return
    }
    sub.acting = true
    call(
      sub,
      { kind: 'surface-receive', panel: sub.panelId, viewer: next.viewer, up: next.up, invoker: invokers.surface },
      invokers.extension,
    )
      .catch((error: unknown) => {
        if ((error as { code?: unknown }).code !== 'worker_stopped')
          options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId}: an action was not handled: ${messageOf(error)}`)
      })
      .finally(() => {
        sub.acting = false
        pump(sub)
      })
  }

  const workers: WorkerSurfaceEvents = {
    down(extensionId, viewerId, json) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.closed || sub.extensionId !== extensionId || sub.viewer !== viewerId) return
      // Measured before it is read: a character is at least one byte.
      if (json.length > STUDIO_SURFACE_LIMITS.downBytes)
        // not-copy: The reason goes only to the server's log.
        return refuseViewer(sub, surfaces.tooLarge, 'an envelope was too large')
      const bytes = Buffer.byteLength(json)
      if (bytes > STUDIO_SURFACE_LIMITS.downBytes)
        // not-copy: The reason goes only to the server's log.
        return refuseViewer(sub, surfaces.tooLarge, 'an envelope was too large')
      let value: unknown
      try {
        value = JSON.parse(json)
      } catch {
        // not-copy: The reason goes only to the server's log.
        return refuseViewer(sub, surfaces.unreadable, 'an envelope was not JSON')
      }
      const down = parseStudioSurfaceDown(value)
      // not-copy: The reason goes only to the server's log.
      if (!down) return refuseViewer(sub, surfaces.unreadable, 'an envelope was not one')
      // A client that cannot keep up starts again from a fresh snapshot rather than fall further behind: past
      // this subscription's own bound, or past half of what its connection holds for every topic together.
      const backlog = sub.subscriber.backlog()
      const { connection } = backlog
      if (
        backlog.frames >= STUDIO_SURFACE_LIMITS.queuedEnvelopes ||
        backlog.bytes + bytes > STUDIO_SURFACE_LIMITS.queuedBytes ||
        connection.frames + 1 > connection.maxFrames / 2 ||
        connection.bytes + bytes > connection.maxBytes / 2
      )
        return swapSlowViewer(sub)
      sub.subscriber.push({ type: 'down', viewer: viewerId, down })
    },
    closed(extensionId, viewerId) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.extensionId !== extensionId || sub.viewer !== viewerId) return
      endViewer(sub, false)
      const at = now()
      sub.closes = [...sub.closes.filter((each) => at - each < RESTART_WINDOW_MS), at]
      if (sub.closes.length > RESTARTS_IN_WINDOW) {
        options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId} started again too often, so it was stopped`)
        unavailable(sub, surfaces.restartingTooOften)
        sub.cancelTimer = setTimer(() => {
          sub.cancelTimer = null
          sub.closes = []
          start(sub)
        }, RESTART_WINDOW_MS)
        return
      }
      start(sub)
    },
    running(extensionId) {
      for (const sub of subscriptions) {
        if (sub.extensionId !== extensionId) continue
        // A worker that started again is a fresh chance for a panel that was stopped.
        clearTimer(sub)
        sub.closes = []
        start(sub)
      }
    },
    stopped(extensionId, message) {
      for (const sub of subscriptions) {
        if (sub.extensionId !== extensionId) continue
        endViewer(sub, false)
        clearTimer(sub)
        unavailable(sub, message ?? surfaces.notInstalled)
      }
    },
    viewing(extensionId) {
      for (const sub of subscriptions) if (sub.extensionId === extensionId) return true
      return false
    },
  }

  /** The subscription of `connectionId` whose viewer this is now or was lately. */
  function subscriptionOf(connectionId: string, viewerId: string): Subscription | null {
    for (const sub of subscriptions)
      if (sub.subscriber.connectionId === connectionId && sub.recent.includes(viewerId)) return sub
    return null
  }

  return {
    workers,
    open(subscriber) {
      const { extensionId, panelId, workspaceId } = subscriber.params
      if (workspaceId !== null && options.workspaceExists && !options.workspaceExists(workspaceId))
        return { ok: false, code: 'not_found', message: surfaces.noWorkspace(workspaceId) }
      let here = 0
      let ofPanel = 0
      for (const sub of subscriptions) {
        if (sub.subscriber.connectionId === subscriber.connectionId) here += 1
        if (sub.extensionId === extensionId && sub.panelId === panelId) ofPanel += 1
      }
      if (here >= STUDIO_SURFACE_LIMITS.subscriptionsPerConnection)
        return {
          ok: false,
          code: 'busy',
          message: surfaces.tooManyHere(STUDIO_SURFACE_LIMITS.subscriptionsPerConnection),
        }
      if (ofPanel >= STUDIO_SURFACE_LIMITS.viewersPerPanel)
        return { ok: false, code: 'busy', message: surfaces.tooManyViewers(STUDIO_SURFACE_LIMITS.viewersPerPanel) }
      if (options.drawsOwnPage?.(extensionId, panelId) === true)
        return { ok: false, code: 'not_found', message: surfaces.desktopOnly }
      const standing = options.workers()?.surfaceStanding(extensionId, panelId) ?? 'absent'
      if (standing === 'undeclared')
        return { ok: false, code: 'not_found', message: surfaces.notDeclared(extensionId, panelId) }
      const sub: Subscription = {
        subscriber,
        extensionId,
        panelId,
        workspaceId,
        args: subscriber.params.args,
        viewer: null,
        recent: [],
        closes: [],
        waiting: [],
        acting: false,
        cancelTimer: null,
        closed: false,
      }
      subscriptions.add(sub)
      // An extension that is not loaded here may be soon (switched on, approved, installed): the subscription waits for it.
      if (standing === 'absent') unavailable(sub, surfaces.notInstalled)
      else start(sub)
      return {
        ok: true,
        close() {
          if (sub.closed) return
          endViewer(sub, true)
          clearTimer(sub)
          sub.closed = true
          subscriptions.delete(sub)
        },
      }
    },
    act(connectionId, viewerId, up) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.closed || sub.viewer !== viewerId || sub.subscriber.connectionId !== connectionId) return
      // An action is never dropped without an answer: past the reader's own bound on actions that wait, the
      // viewer starts again from a snapshot, which answers them all by starting the client's count again.
      if (sub.waiting.length >= STUDIO_SURFACE_LIMITS.waitingActions) {
        options.log?.(
          `[surfaces] ${sub.extensionId}/${sub.panelId}: a viewer sent more actions than wait, so it started again`,
        )
        endViewer(sub, true)
        start(sub)
        return
      }
      sub.waiting.push({ viewer: viewerId, up })
      pump(sub)
    },
    reopen(connectionId, viewerId, args, invokers) {
      const sub = subscriptionOf(connectionId, viewerId)
      if (!sub || sub.closed) return
      sub.args = args
      const viewer = sub.viewer
      if (viewer === null) return
      void call(
        sub,
        { kind: 'surface-reopen', panel: sub.panelId, viewer, ...(args === undefined ? {} : { args }) },
        invokers.extension,
      ).catch(() => undefined)
    },
    async saveSecret(connectionId, viewerId, secret, invoker) {
      const sub = subscriptionOf(connectionId, viewerId)
      if (!sub || sub.closed || !options.keepSecret) return { ok: false, message: surfaces.secretNotKept }
      try {
        return await options.keepSecret(sub.extensionId, secret, invoker)
      } catch {
        // The cause is not logged: it may quote what was typed.
        options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId}: a secret could not be kept`)
        return { ok: false, message: surfaces.secretNotKept }
      }
    },
    panelOf(connectionId, viewerId) {
      const sub = subscriptionOf(connectionId, viewerId)
      return sub ? { extensionId: sub.extensionId, panelId: sub.panelId, workspaceId: sub.workspaceId } : null
    },
  }
}

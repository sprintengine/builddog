import { randomUUID } from 'node:crypto'

import {
  STUDIO_SURFACE_LIMITS,
  parseStudioSurfaceDown,
  type StudioSurfacePanelRef,
  type StudioSurfacePush,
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
// client says.

/** Who a connection is, as the panel and as the extension's host calls see it, built from its grant now. */
export type SurfaceInvokers = { surface: WorkerSurfaceInvoker; extension: ExtensionInvoker }

/** The workers, as the hub reaches them. */
export type SurfaceWorkerPort = {
  surfaceStanding(extensionId: string, panelId: string): 'absent' | 'undeclared' | 'declared'
  surfaceCall(extensionId: string, call: WorkerSurfaceCall, invoker: ExtensionInvoker): Promise<void>
  surfaceLeave(extensionId: string, panelId: string, viewerId: string): void
}

/** One client's subscription, as its connection hands it over. */
export type SurfaceSubscriber = {
  connectionId: string
  params: StudioSurfacePanelRef
  /** Who the connection is now; null once its grant is gone. */
  invokers(): SurfaceInvokers | null
  /** One push to the client. */
  push(payload: StudioSurfacePush): void
  /** What waits to go out to the client for this subscription. */
  backlog(): { frames: number; bytes: number }
  /** Drop what waits to go out for this subscription. */
  dropBacklog(): void
}

export type SurfaceOpenOutcome =
  { ok: true; close(): void } | { ok: false; code: 'busy' | 'not_found'; message: string }

export type SurfacePanelHub = {
  /** A client subscribes to a panel. */
  open(subscriber: SurfaceSubscriber): SurfaceOpenOutcome
  /** One action from a client's viewer; dropped unless it is that connection's current viewer. */
  act(connectionId: string, viewerId: string, up: StudioSurfaceUp, invokers: SurfaceInvokers): void
  /** The client opened the panel again with new `args`. */
  reopen(connectionId: string, viewerId: string, args: unknown, invokers: SurfaceInvokers): void
  /** What the workers tell the hub. */
  readonly workers: WorkerSurfaceEvents
}

/** How many viewer ids of one subscription a `surfaces.reopen` may still name: the current one and a few before it. */
const RECENT_VIEWERS = 4
/** A subscription whose panel starts again more often than this in `RESTART_WINDOW_MS` is stopped, not looped. */
const RESTARTS_IN_WINDOW = 8
const RESTART_WINDOW_MS = 60_000

type Subscription = {
  subscriber: SurfaceSubscriber
  extensionId: string
  panelId: string
  workspaceId: string | null
  args: unknown
  /** The viewer that the panel sends to now; null while none is subscribed. */
  viewer: string | null
  recent: string[]
  starts: number[]
  closed: boolean
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > STUDIO_SURFACE_LIMITS.refusalChars
    ? `${text.slice(0, STUDIO_SURFACE_LIMITS.refusalChars - 1)}…`
    : text
}

export function createSurfacePanelHub(options: {
  workers: () => SurfaceWorkerPort | null
  log?: (message: string) => void
  now?: () => number
}): SurfacePanelHub {
  const subscriptions = new Set<Subscription>()
  const viewers = new Map<string, Subscription>()
  const now = options.now ?? Date.now
  const surfaces = copy.server.extensions.surfaces

  function call(sub: Subscription, made: WorkerSurfaceCall, invoker: ExtensionInvoker): Promise<void> {
    const port = options.workers()
    if (!port) return Promise.reject(new Error(surfaces.notInstalled))
    return port.surfaceCall(sub.extensionId, made, invoker)
  }

  function unavailable(sub: Subscription, message: string): void {
    if (!sub.closed) sub.subscriber.push({ type: 'unavailable', message })
  }

  /** The current viewer goes: the worker forgets it, and anything that it sends after is dropped. */
  function endViewer(sub: Subscription, tellWorker: boolean): void {
    const viewer = sub.viewer
    if (viewer === null) return
    sub.viewer = null
    viewers.delete(viewer)
    if (tellWorker) options.workers()?.surfaceLeave(sub.extensionId, sub.panelId, viewer)
  }

  /** A new viewer for the subscription, under an id never used before: the panel sends it a snapshot. */
  function start(sub: Subscription): void {
    if (sub.closed || sub.viewer !== null) return
    const invokers = sub.subscriber.invokers()
    if (!invokers) return
    const at = now()
    sub.starts = [...sub.starts.filter((each) => at - each < RESTART_WINDOW_MS), at]
    if (sub.starts.length > RESTARTS_IN_WINDOW) {
      options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId} started again too often, so it was stopped`)
      unavailable(sub, surfaces.restartingTooOften)
      return
    }
    const id = randomUUID()
    sub.viewer = id
    sub.recent = [id, ...sub.recent].slice(0, RECENT_VIEWERS)
    viewers.set(id, sub)
    const viewer = {
      id,
      workspaceId: sub.workspaceId,
      ...(sub.args === undefined ? {} : { args: sub.args }),
      invoker: invokers.surface,
    }
    call(sub, { kind: 'surface-subscribe', panel: sub.panelId, viewer }, invokers.extension).catch((error: unknown) => {
      if (sub.viewer !== id) return
      endViewer(sub, false)
      // A worker that stopped says why itself (`stopped`), and its viewers subscribe again when it runs.
      if ((error as { code?: unknown }).code === 'worker_stopped') return
      unavailable(sub, messageOf(error))
    })
  }

  /** What the panel sent cannot go to the client: the viewer ends, and the subscription waits for the worker to start again. */
  function refuseViewer(sub: Subscription, message: string, why: string): void {
    options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId}: ${why}`)
    endViewer(sub, true)
    unavailable(sub, message)
  }

  const workers: WorkerSurfaceEvents = {
    down(extensionId, viewerId, json) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.closed || sub.extensionId !== extensionId || sub.viewer !== viewerId) return
      // Measured before it is read: a character is at least one byte.
      if (json.length > STUDIO_SURFACE_LIMITS.downBytes)
        return refuseViewer(sub, surfaces.tooLarge, 'an envelope was too large')
      const bytes = Buffer.byteLength(json)
      if (bytes > STUDIO_SURFACE_LIMITS.downBytes)
        return refuseViewer(sub, surfaces.tooLarge, 'an envelope was too large')
      let value: unknown
      try {
        value = JSON.parse(json)
      } catch {
        return refuseViewer(sub, surfaces.unreadable, 'an envelope was not JSON')
      }
      const down = parseStudioSurfaceDown(value)
      if (!down) return refuseViewer(sub, surfaces.unreadable, 'an envelope was not one')
      // A client that cannot keep up starts again from a fresh snapshot rather than fall further behind.
      const backlog = sub.subscriber.backlog()
      if (
        backlog.frames >= STUDIO_SURFACE_LIMITS.queuedEnvelopes ||
        backlog.bytes + bytes > STUDIO_SURFACE_LIMITS.queuedBytes
      ) {
        endViewer(sub, true)
        sub.subscriber.dropBacklog()
        start(sub)
        return
      }
      sub.subscriber.push({ type: 'down', viewer: viewerId, down })
    },
    closed(extensionId, viewerId) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.extensionId !== extensionId || sub.viewer !== viewerId) return
      endViewer(sub, false)
      start(sub)
    },
    running(extensionId) {
      for (const sub of subscriptions) if (sub.extensionId === extensionId) start(sub)
    },
    stopped(extensionId, message) {
      for (const sub of subscriptions) {
        if (sub.extensionId !== extensionId) continue
        endViewer(sub, false)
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
        starts: [],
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
          sub.closed = true
          subscriptions.delete(sub)
        },
      }
    },
    act(connectionId, viewerId, up, invokers) {
      const sub = viewers.get(viewerId)
      if (!sub || sub.closed || sub.viewer !== viewerId || sub.subscriber.connectionId !== connectionId) return
      void call(
        sub,
        { kind: 'surface-receive', panel: sub.panelId, viewer: viewerId, up, invoker: invokers.surface },
        invokers.extension,
      ).catch((error: unknown) => {
        if ((error as { code?: unknown }).code !== 'worker_stopped')
          options.log?.(`[surfaces] ${sub.extensionId}/${sub.panelId}: an action was not handled: ${messageOf(error)}`)
      })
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
  }
}

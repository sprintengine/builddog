import type {
  StudioExtensionDoorNav,
  StudioModuleAnswer,
  StudioModuleEvent,
  StudioModuleNotification,
} from '../../../packages/studio-protocol/src/public'
import type { ExtensionInvoker } from '../../main/module-host/extension-invocation'
import type { ExtensionFrameCallRequest } from '../../main/module-host/extension-frame-calls'
import type { StudioExtensionCallAnswer } from '../../../packages/studio-protocol/src/public'
import type { ModuleLifecycle } from '../../main/modules/module-lifecycle'
import type { SurfacePanelHub } from '../extensions/surfaces/surface-hub'
import type { SpeechService } from '../speech/speech-service'
import { copy } from '../../shared/copy'

// What a Studio's modules say to its clients, between the module kernel and
// the Studio RPC: the kernel delivers each event and bell row here, and every
// connection following `extension.events` or `extension.notifications` listens.
// The kernel keeps the recent bell rows; a new `extension.notifications`
// subscriber is sent those first, read from the kernel through `readRecentFrom`.
//
// A module's declared methods are called through here too: the router hands
// `extension.read` / `extension.operate` to `call`, which the kernel serves once it
// exists (`serveCallsFrom`); before then, and on a Studio with no kernel, a
// call is answered `extension_unavailable`.
//
// So are the host calls an extension's frames make (`extension.call`): the
// router hands each to `frameCall`, as the connection whose client drew the
// frame, which the kernel answers once it exists (`serveFrameCallsFrom`).
// Each call is held to the extension's approval and to that connection's own
// grant.
//
// What runs here (`extension.list`, and the owner's `extension.setEnabled`,
// `.install`, `.approve`, `.uninstall`) is the lifecycle's, served once the
// kernel exists (`serveLifecycleFrom`).
//
// So are the clients' viewers of the extensions' surface panels
// (`surfaces.panel`, `surfaces.act`, `surfaces.reopen`): the connection and
// the router hand them to the surface hub (surface-hub.ts), which the
// server's workers serve once they exist (`serveSurfacesFrom`).
//
// So is dictation (`speech.*`): the speech providers that the extensions
// contribute, which the server's modules serve (`serveSpeechFrom`).
//
// What is installed or approved here changing (the lifecycle's install,
// approval and uninstall, a marketplace install) is told to every connection following
// `extension.changed` (`deliverChanged`), so its windows list and load the
// extensions again.
//
// So is the sidebar list that a frame door's worker set last
// (`studio.setDoorNav`, `setDoorNav` here): the hub keeps the last one for
// each door, and every connection following `extension.doorNav` is sent it
// at once and then each new one.
//
// Delivery is best effort per listener: one connection whose send throws does
// not keep the row or event from the others.

/** One call of a module's method, as the router hands it over. */
export type StudioModuleCallRequest = {
  moduleId: string
  method: string
  access: 'read' | 'operate'
  params: unknown
  clientId: string
  /** An operate's command id, namespaced by the client. */
  commandId?: string
  /** The connection that sent it, on whose behalf the handler runs. */
  invoker: ExtensionInvoker
}

/** The module's answer, or the host's refusal before the module heard the call. */
export type StudioModuleCallOutcome =
  | { ok: true; answer: StudioModuleAnswer }
  | { ok: false; code: 'extension_unavailable' | 'extension_method_unknown' | 'invalid_params'; message: string }

export type StudioModules = {
  /** Call a module's declared method. Rejects when its handler throws. */
  call(request: StudioModuleCallRequest): Promise<StudioModuleCallOutcome>
  /** Where calls are served from: the kernel, once it exists. */
  serveCallsFrom(serve: (request: StudioModuleCallRequest) => Promise<StudioModuleCallOutcome>): void
  /** One host call a frame made; refused `unavailable` before a kernel. */
  frameCall(request: ExtensionFrameCallRequest): Promise<StudioExtensionCallAnswer>
  /** Where frame calls are served from: the kernel, once it exists. */
  serveFrameCallsFrom(serve: (request: ExtensionFrameCallRequest) => Promise<StudioExtensionCallAnswer>): void
  /** What lists and changes the modules that run here; null before a kernel is wired. */
  lifecycle(): ModuleLifecycle | null
  serveLifecycleFrom(lifecycle: ModuleLifecycle): void
  /** The viewers of the extensions' surface panels; null before the workers are wired. */
  surfaces(): SurfacePanelHub | null
  serveSurfacesFrom(surfaces: SurfacePanelHub): void
  /** Dictation, over the speech providers that the extensions contribute; null before the modules are wired. */
  speech(): SpeechService | null
  serveSpeechFrom(speech: SpeechService): void
  /** One event a module emitted, to every listener, in the order delivered. */
  deliverEvent(event: StudioModuleEvent): void
  /** One bell row, to every listener. The kernel has already kept it. */
  deliverNotification(notification: StudioModuleNotification): void
  /**
   * One bell row the Studio itself raised (the catalogue's kill, hold and
   * update notices): kept here beside the kernel's, so a client that was not
   * connected is sent it when it follows the bell again, then delivered.
   */
  deliverKeptNotification(notification: StudioModuleNotification): void
  /** Hear each event from now on; returns the unsubscriber. */
  onEvent(listener: (event: StudioModuleEvent) => void): () => void
  /** What is installed or approved here changed, to every listener. */
  deliverChanged(): void
  /** Hear each change of what is installed or approved; returns the unsubscriber. */
  onChanged(listener: () => void): () => void
  /** One extension's settings values changed, to every listener. */
  deliverSettingsChanged(moduleId: string): void
  /** Hear whose settings values changed; returns the unsubscriber. */
  onSettingsChanged(listener: (moduleId: string) => void): () => void
  /** Keep the list that a frame door's worker set, and tell every listener. */
  setDoorNav(moduleId: string, doorId: string, nav: StudioExtensionDoorNav['nav']): void
  /** The list that a frame door's worker set last, or null before it set one. */
  doorNav(moduleId: string, doorId: string): StudioExtensionDoorNav['nav']
  /** Hear each list that a frame door's worker sets; returns the unsubscriber. */
  onDoorNav(listener: (change: { moduleId: string; doorId: string } & StudioExtensionDoorNav) => void): () => void
  /** Hear each bell row from now on; returns the unsubscriber. */
  onNotification(listener: (notification: StudioModuleNotification) => void): () => void
  /** The rows the kernel still keeps, oldest first, as copies. Empty before a kernel is wired. */
  recentNotifications(): StudioModuleNotification[]
  /** Where the kept rows are read from: the kernel, once it exists. */
  readRecentFrom(read: () => ReadonlyArray<StudioModuleNotification>): void
}

/** How many of the Studio's own bell rows are kept for a client that follows later, as the kernel keeps its. */
const KEPT_NOTIFICATION_LIMIT = 50

export function createStudioModuleHub(options: { log?: (message: string) => void } = {}): StudioModules {
  const eventListeners = new Set<(event: StudioModuleEvent) => void>()
  const notificationListeners = new Set<(notification: StudioModuleNotification) => void>()
  const changedListeners = new Set<(value: null) => void>()
  const settingsListeners = new Set<(moduleId: string) => void>()
  let readRecent: () => ReadonlyArray<StudioModuleNotification> = () => []
  const kept: StudioModuleNotification[] = []
  let serve: ((request: StudioModuleCallRequest) => Promise<StudioModuleCallOutcome>) | null = null
  let serveFrameCall: ((request: ExtensionFrameCallRequest) => Promise<StudioExtensionCallAnswer>) | null = null
  let lifecycle: ModuleLifecycle | null = null
  let surfaces: SurfacePanelHub | null = null
  let speech: SpeechService | null = null
  // The last list that each frame door's worker set, by `moduleId\ndoorId`.
  const doorNavs = new Map<string, StudioExtensionDoorNav['nav']>()
  const doorNavListeners = new Set<(change: { moduleId: string; doorId: string } & StudioExtensionDoorNav) => void>()

  function each<T>(listeners: Set<(value: T) => void>, value: T, what: string): void {
    // A copy, so a listener that unsubscribes (or subscribes) while hearing does not skip another.
    for (const listener of [...listeners]) {
      try {
        listener(value)
      } catch (error) {
        options.log?.(
          `A module ${what} could not be sent to a client: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
  }

  return {
    async call(request) {
      if (!serve)
        return {
          ok: false,
          code: 'extension_unavailable',
          message: copy.server.rpc.studioModules.extensionIsNotRunningOn(request.moduleId),
        }
      return serve(request)
    },
    serveCallsFrom(next) {
      serve = next
    },
    async frameCall(request) {
      if (!serveFrameCall)
        return {
          ok: false,
          code: 'unavailable',
          message: copy.server.rpc.studioModules.extensionIsNotRunningOn(request.moduleId),
        }
      return serveFrameCall(request)
    },
    serveFrameCallsFrom(serve) {
      serveFrameCall = serve
    },
    lifecycle: () => lifecycle,
    serveLifecycleFrom(next) {
      lifecycle = next
    },
    surfaces: () => surfaces,
    serveSurfacesFrom(next) {
      surfaces = next
    },
    speech: () => speech,
    serveSpeechFrom(next) {
      speech = next
    },
    deliverEvent: (event) => each(eventListeners, event, 'event'),
    deliverNotification: (notification) => each(notificationListeners, notification, 'notification'),
    deliverKeptNotification(notification) {
      kept.push(notification)
      if (kept.length > KEPT_NOTIFICATION_LIMIT) kept.splice(0, kept.length - KEPT_NOTIFICATION_LIMIT)
      each(notificationListeners, notification, 'notification')
    },
    deliverChanged: () => each(changedListeners, null, 'change'),
    // not-copy: This names the event in a line that only reaches the server's log.
    deliverSettingsChanged: (moduleId) => each(settingsListeners, moduleId, 'settings change'),
    onSettingsChanged(listener) {
      settingsListeners.add(listener)
      return () => {
        settingsListeners.delete(listener)
      }
    },
    onChanged(listener) {
      const heard = () => listener()
      changedListeners.add(heard)
      return () => {
        changedListeners.delete(heard)
      }
    },
    setDoorNav(moduleId, doorId, nav) {
      doorNavs.set(`${moduleId}\n${doorId}`, nav)
      // not-copy: This names the list in a line that only reaches the server's log.
      each(doorNavListeners, { moduleId, doorId, nav }, 'door list')
    },
    doorNav: (moduleId, doorId) => doorNavs.get(`${moduleId}\n${doorId}`) ?? null,
    onDoorNav(listener) {
      doorNavListeners.add(listener)
      return () => {
        doorNavListeners.delete(listener)
      }
    },
    onEvent(listener) {
      eventListeners.add(listener)
      return () => {
        eventListeners.delete(listener)
      }
    },
    onNotification(listener) {
      notificationListeners.add(listener)
      return () => {
        notificationListeners.delete(listener)
      }
    },
    recentNotifications: () =>
      [...readRecent(), ...kept]
        .sort((a, b) => a.emittedAt - b.emittedAt)
        .map((notification) => structuredClone(notification)),
    readRecentFrom(read) {
      readRecent = read
    },
  }
}

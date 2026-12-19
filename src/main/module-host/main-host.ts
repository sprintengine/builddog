import { createHash } from 'node:crypto'
import type { ExtensionHookHandlers } from '../../../packages/extension-sdk/src/hooks'
import type { ExtensionWorkerEvents } from '../../../packages/extension-sdk/src/events'
import type { SurfacePanelServer } from '../../../packages/extension-sdk/src/surfaces/panel'
import {
  hiddenPageError,
  type HiddenPageCallOptions,
  type HiddenPageHandle,
} from '../../../packages/extension-sdk/src/hidden-pages'
import type { HiddenPagesPort } from '../../server/extensions/hidden-pages/hidden-pages'
import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'

import {
  moduleEventPayloadProblem,
  validateModuleEventTopic,
  type ModuleEventEnvelope,
} from '../../shared/modules/events'
import type { CapabilityManifest, ModuleFileDigests } from '../../shared/modules/manifest'
import {
  isModuleMethodName,
  type ModuleMethodAccess,
  type ModuleMethodAnswer,
  type ModuleMethodContext,
  type ModuleMethodContract,
  type ModuleMethodContracts,
  type ModuleMethodRegistration,
  type ModuleMethodRegistrations,
} from '../../shared/modules/methods'
import type { ModuleWorkspaceGitInfoResult } from '../../shared/modules/workspace-view'
import { coreMcpToolConflict, mcpToolWireName, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import type { ModuleChatRuntimeOption } from '../../shared/modules/conversation-service'
import {
  validateModuleNotifyInput,
  type ModuleNotification,
  type ModuleNotificationDelivery,
  type ModuleNotifyInput,
} from '../../shared/modules/notifications'
import type { EnsureSkillInstalledResult, ModuleSkillStatusResult } from '../../shared/modules/skills'
import { hostSupports, type HostCapability } from '../../shared/modules/host-api'
import type { ExtensionMcpToolContribution } from '../../../packages/extension-sdk/src/extension-manifest'
import {
  ensureSkillInstalled as ensureSkillInstalledOnDisk,
  getSkillStatus as getSkillStatusOnDisk,
} from '../builtin-skills'
import { resolveContainedPath } from '../modules/entry-containment'
import { watchReplacementCall, withReplacementCall } from '../modules/extension-replacement-log'
import { extensionCommandRuns } from '../../server/extensions/events/command-runs'
import { EXTENSION_COMMAND_ACTIONS } from '../../../packages/extension-sdk/src/extension-manifest'
import {
  createPanelOpenBudgets,
  panelOpenArgsProblem,
  readPanelOpenShape,
  type ExtensionPanelOpenRequest,
  type ExtensionPanelOpenResult,
  type PanelOpenBudgets,
} from '../../../packages/extension-sdk/src/panels'
import type { JsonValue } from '../../../packages/extension-sdk/src/json-value'
import { doorNavProblem, normalizeDoorNav, type ExtensionDoorNav } from '../../../packages/extension-sdk/src/door-nav'
import type { StudioExtensionCallAnswer } from '../../../packages/studio-protocol/src/public'
import {
  createExtensionFrameCalls,
  type ExtensionFrameCallRequest,
  type ExtensionFrameCallDeps,
} from './extension-frame-calls'
import type { ModuleAppStateMirror } from './module-app-state-mirror'
import {
  EXTENSION_MAIN_HOST_METHODS,
  extensionHostService,
  type ExtensionHostRequirement,
} from '../../../packages/extension-sdk/src/services'
import {
  boundToRegistrant,
  currentInvoker,
  narrowerThanThePerson,
  runAsInvoker,
  type ExtensionInvoker,
} from './extension-invocation'
import {
  ExtensionHostRefusal,
  gateExtensionHostCall,
  refuseExtensionHostCall,
  type ExtensionHostDecision,
} from './extension-host-gate'
import { copy } from '../../shared/copy'

/** An `openPanel` refused as `invalid_params`, naming the extension and why. */
function invalidPanelOpen(moduleId: string, why: string): Error {
  return Object.assign(new Error(copy.modules.mainHost.openPanelRefused(moduleId, why)), { code: 'invalid_params' })
}

/** One of Studio's actions an extension may name: a command's `action`, or one it `replaces` (a subset). */
function isStudioAction(action: unknown): action is string {
  return typeof action === 'string' && (EXTENSION_COMMAND_ACTIONS as readonly string[]).includes(action)
}

// Main-process host kernel. Replaces the static, central wiring in
// app-services.ts / register-*-ipc.ts with registries that capability modules
// register themselves into. Each module receives a scoped `MainHost` that
// carries its own id but shares the kernel's registries, so cross-module
// services and IPC ownership are tracked centrally.

type StartupHook = () => void | Promise<void>
type ShutdownBeginHook = () => void | Promise<void>
type ShutdownHook = () => void | Promise<void>

/**
 * Typed handle for a service one module provides and others require, without
 * direct imports across module boundaries. Create one per service contract.
 */
export type ServiceToken<T> = { readonly key: string; readonly __type?: T }

export function createServiceToken<T>(key: string): ServiceToken<T> {
  return { key }
}

export type SidecarSpec = {
  id: string
  /** e.g. 'process'. Free-form; the owner's lifecycle interprets it. */
  kind: string
  /** Entry point or executable, depending on kind. */
  module?: string
  description?: string
  /**
   * When the kernel spawns the sidecar: 'startup' (default) starts it during
   * `runStartup` in registration order; 'demand' leaves spawning to the owner
   * via the registration handle (for lazily-started daemons). Only meaningful
   * when a lifecycle is registered.
   */
  startOn?: 'startup' | 'demand'
}

export type SidecarRunState = 'declared' | 'stopped' | 'starting' | 'running' | 'failed'

export type SidecarStartOptions = {
  /** Merged into the child env for this start only (e.g. a per-start token). */
  env?: Record<string, string>
}

/**
 * Handle returned by `registerSidecar`. `start`/`stop` drive the registered
 * lifecycle; a sidecar registered without one is a declaration, and `start`
 * refuses it.
 */
export type SidecarHandle = {
  start(options?: SidecarStartOptions): Promise<void>
  stop(): Promise<void>
  status(): SidecarRuntimeStatus
}

// Process control a module hands the kernel along with its sidecar spec. The
// kernel owns *when* start/stop run and the resulting status; the lifecycle
// owns *how* (the module keeps its existing process management).
export type SidecarLifecycle = {
  /** Spawn the process; resolve once running. Rejection is a spawn failure. */
  start(options?: SidecarStartOptions): Promise<void>
  stop(): Promise<void>
  /**
   * Truth source for demand-spawned processes whose starts can also be
   * triggered outside the kernel handle: when provided, status queries
   * reflect it instead of only kernel-observed transitions.
   */
  status?(): { state: SidecarRunState; error?: string }
}

export type SidecarRuntimeStatus = {
  id: string
  moduleId: string
  kind: string
  description?: string
  state: SidecarRunState
  error?: string
}

// One MCP tool a module contributed to the Studio gateway, with the ownership
// the gateway needs to gate calls on the owner's live enablement.
export type McpToolContribution = {
  moduleId: string
  /** The owner's manifest displayName when resolvable, for user-facing errors. */
  moduleDisplayName: string
  registration: McpToolRegistration
}

/**
 * The app's skill installer, as a module reaches it (src/main/builtin-skills.ts).
 * Injectable so the kernel's own tests can watch the host surface without
 * touching the filesystem.
 */
export type ModuleSkillHostRegistry = {
  ensureInstalled(workspaceRoot: string, skillId: string): Promise<EnsureSkillInstalledResult>
  /** The same check, read only: nothing is written to the workspace. */
  getStatus(workspaceRoot: string, skillId: string): Promise<ModuleSkillStatusResult>
}

// The service keys a third-party module may resolve: exactly the tokens the
// SDK publishes (its exported tokens and the private ones behind its
// get*Service helpers). Everything else in the kernel is app-internal.
export const THIRD_PARTY_SERVICE_KEYS: ReadonlySet<string> = new Set([
  'core.workspace',
  'core.workspace-context',
  'core.module-storage',
  'companion-agents.module-service',
  'scheduled-agents.module-service',
  'conversation.module-service',
  'module-secrets.module-service',
  'github.module-service',
  // Usage and activity services.
  'usage.module-service',
  'usage-limits.module-service',
  'activity.module-service',
  'text-generation.module-service',
  // Pull requests as the server's record reads them (module-pull-requests.ts).
  'pull-requests.module-service',
  // The person's terminals, for a worker (extension-terminals.ts).
  'terminals.module-service',
])

// Those of them whose every method takes the calling module's id first (the
// SDK's get*Service helpers close over `host.moduleId`). A third-party module
// is handed each as itself: a call naming another module's id is refused, so
// one extension cannot act with another's permissions, chats, secrets or
// storage. `core.workspace` and `core.workspace-context` name no module.
const MODULE_ID_FIRST_SERVICE_KEYS: ReadonlySet<string> = new Set(
  [...THIRD_PARTY_SERVICE_KEYS].filter((key) => key !== 'core.workspace' && key !== 'core.workspace-context'),
)

/** Every member a service offers: its own and its class's, never Object's own. */
function memberNames(target: object): PropertyKey[] {
  const names = new Set<PropertyKey>()
  for (
    let level: object | null = target;
    level && level !== Object.prototype && level !== Function.prototype;
    level = Object.getPrototypeOf(level) as object | null
  )
    for (const name of Reflect.ownKeys(level)) if (name !== 'constructor') names.add(name)
  return [...names]
}

/**
 * What a call hands back that is a capability rather than data: an object
 * literal (or one with no prototype) that carries a function. A class's
 * instance (a Map, a Date) is passed as it is, as a caller relies on it being
 * one; data is passed as it is.
 */
function isCapability(value: unknown): value is object {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  if (prototype !== Object.prototype && prototype !== null) return false
  return Reflect.ownKeys(value).some(
    (name) => typeof Reflect.getOwnPropertyDescriptor(value, name)?.value === 'function',
  )
}

// The app-internal service behind `MainHost.listChatRuntimes` (the agent
// runtime module provides it, as ChatRuntimesToken). A host method rather than
// a published token: every module may read it, with no permission to declare.
export const CHAT_RUNTIMES_SERVICE_KEY = 'core.chat-runtimes'

const defaultSkillRegistry: ModuleSkillHostRegistry = {
  ensureInstalled: ensureSkillInstalledOnDisk,
  getStatus: getSkillStatusOnDisk,
}

export type MainHost = {
  /** The module currently registering. Useful for diagnostics and ownership. */
  readonly moduleId: string
  /** Whether this host provides `capability` now; false for names it does not know. */
  supports(capability: HostCapability): boolean
  /**
   * The agent runtimes a chat can run on, as the renderer's `listChatRuntimes`
   * lists them, with the ones this machine lacks marked unavailable. Empty
   * when the agent runtime module provides no list.
   */
  listChatRuntimes(): Promise<ModuleChatRuntimeOption[]>
  /**
   * Declare the methods this module serves its renderer half, and any client
   * the person granted `extensions:read` / `extensions:operate`, over the Studio
   * protocol's `extension.read` and `extension.operate`. Each names its access
   * (`read` or `operate`, the only entry it is called through), a validator
   * for its params and a handler; a handler's result must be JSON. Names are
   * a lower-case letter, then letters, digits, dots and dashes: the module id
   * is their namespace. The whole batch is validated before any of it lands,
   * a name this module already declares is an error, and unloading the module
   * takes its methods with it. An extension's own methods need no
   * permission.
   */
  registerMethods<Cs extends ModuleMethodContracts = ModuleMethodContracts>(
    methods: ModuleMethodRegistrations<Cs>,
  ): void
  /**
   * Contribute MCP tools to the always-on Studio gateway. Registrations are
   * owned by this module's id: a name another
   * module already holds — or a core gateway tool's (`coreMcpToolNames`) — is
   * a registration error, and the whole batch is
   * validated before any tool lands so a rejected batch registers nothing.
   * Availability follows the owner's live enablement at the gateway — tools
   * of a disabled-but-registered module stay listed and answer an actionable
   * enable error instead of running.
   *
   * An extension must hold `tools:contribute`, and its tools are treated
   * as mutating unless they say `mutates: false`: an undeclared write is the
   * mistake that costs, so the default errs toward the audited, gated scope.
   */
  registerMcpTools(tools: McpToolRegistration[]): void
  /**
   * Serve the hooks an extension's extension.json lists. Only an extension's
   * worker serves hooks: its process registers them with its server
   * (server/extensions/workers/worker-session.ts), which runs them; a part of
   * Studio's own in this process has none, and is refused. Answers what takes
   * the handlers back out.
   */
  registerHooks(handlers: ExtensionHookHandlers): () => void
  /**
   * Serve an extension's surface panels. Only an extension's worker owns
   * panels: its process registers them with its server (worker-entry.ts),
   * whose surface hub carries them to every client that shows one
   * (server/extensions/surfaces/surface-hub.ts). A part of Studio's own in
   * this process has none, and is refused.
   */
  registerPanels(panels: ReadonlyArray<{ readonly id: string; readonly server: SurfacePanelServer }>): void
  /** Studio's events: an extension's worker hears them (worker-entry.ts); a module in Studio's own process cannot. */
  readonly events: ExtensionWorkerEvents
  /**
   * Make one of the app's skills present in a workspace now, rather than at
   * the next spawn — how a module pre-installs the skill an agent will be told
   * to invoke. Never throws; an unknown
   * id answers `{ ok: false, status: 'unknown-skill' }`.
   */
  ensureSkillInstalled(workspaceRoot: string, skillId: string): Promise<EnsureSkillInstalledResult>
  /**
   * Whether a skill is present in a workspace, without writing anything: the
   * read half of `ensureSkillInstalled`, answering in the same vocabulary
   * (`missing` and `update-available` are the states `ensure…` would act on).
   * Never throws.
   */
  getSkillStatus(workspaceRoot: string, skillId: string): Promise<ModuleSkillStatusResult>
  /**
   * The module's private directory under the app's per-user data, created on
   * demand (by the storage service) and removed at uninstall
   * (forget-modules.ts). Throws when no storage service is provided.
   */
  getModuleDataDir(): string
  /**
   * The absolute path of a file the module was verified with, while its bytes
   * still match. Throws for anything else.
   */
  getAssetPath(relativePath: string): string
  /**
   * A workspace's checked-out branch and remotes (with `owner/repo` for a
   * GitHub one), read by git from the workspace's folder. An extension must
   * hold `workspace:read`. Never throws.
   */
  getWorkspaceGitInfo(workspaceId: string): Promise<ModuleWorkspaceGitInfoResult>
  /**
   * One key of the module's app-level state — the namespace its Settings
   * section and `RendererHost.setModuleAppState` write — as main's mirror last
   * heard it from a window, persisted, so it reads with no window open.
   * Read-only: main never writes it back. `undefined` when never set.
   */
  getModuleAppState<T = unknown>(key: string): T | undefined
  /**
   * Hear the module's whole app-state namespace whenever it changes (not on
   * subscribe). Returns the unsubscriber; unloading the module drops it too.
   */
  watchModuleAppState(cb: (values: Readonly<Record<string, unknown>>) => void): () => void
  provideService<T>(token: ServiceToken<T>, factory: (host: MainHost) => T): T
  /**
   * A third-party module resolves only the services the SDK publishes a token
   * for (THIRD_PARTY_SERVICE_KEYS) and services other third-party modules
   * provide; any other key throws rather than answering undefined.
   */
  getService<T>(token: ServiceToken<T>): T | undefined
  requireService<T>(token: ServiceToken<T>): T
  onStartup(hook: StartupHook): void
  /**
   * Run early, before the core shell tears down shared infrastructure
   * (automation, terminal runtime). Use it to stop self-scheduled loops and
   * flip a shutting-down flag so no new work is dispatched during teardown;
   * defer awaiting in-flight work to `onShutdown`. Begin hooks run in
   * registration order, opposite the reverse order of `onShutdown`.
   */
  onShutdownBegin(hook: ShutdownBeginHook): void
  onShutdown(hook: ShutdownHook): void
  /**
   * Declare a sidecar process this module owns. With a module-supplied
   * lifecycle, the kernel owns when spawn/stop run: 'startup' sidecars spawn
   * during runStartup and every lifecycle sidecar is stopped during runShutdown.
   * Spawn failures are recorded as a queryable 'failed' status and surfaced as
   * a module-identified error notification. Without a lifecycle the
   * registration stays declarative (status 'declared').
   */
  registerSidecar(spec: SidecarSpec, lifecycle?: SidecarLifecycle): SidecarHandle
  /**
   * Surface a user-visible status notification: a row in Settings ▸ Log of
   * every open window (and a toast for an error), under this module's display name. The source module id is
   * stamped from this host's scope; invalid payloads throw. Emission is
   * flood-bounded per module (identical repeats and rate overruns are dropped).
   * `target` names one of this module's own global surfaces for the row to
   * open. `supports('notifications')` is true where delivery is wired.
   */
  notify(input: ModuleNotifyInput): void
  /**
   * Run one of Studio's own actions in the window whose call set this code
   * off (`extension.commandRuns`), never a replacement of it; refused for
   * work no window set off.
   */
  runCommand(action: string): Promise<void>
  /**
   * Show one of this module's own panels as a tab of a workspace's pane, with
   * an argument it reads (`openExtensionPanel` in the kernel's options). The
   * module's id is stamped here, so a module opens only its own panels; it is
   * rate limited per module (`PANEL_OPEN_RATE_LIMIT`).
   */
  openPanel(request?: ExtensionPanelOpenRequest): Promise<ExtensionPanelOpenResult>
  /**
   * One of this module's hidden pages (`contributes.hiddenPages`), which the
   * kernel's `hiddenPages` runs: a page with a browser's DOM and no window.
   * The module's id is stamped here, so a module calls only its own pages.
   * Where no pages are wired, every call rejects `unavailable`.
   */
  hiddenPage(id: string): HiddenPageHandle
  /**
   * Set the sidebar list of one of this module's frame doors that says
   * `sidebarFromWorker` (`publishDoorNav` in the kernel's options). The
   * module's id is stamped here, so a module sets only its own doors' lists.
   */
  setDoorNav(door: string, nav: ExtensionDoorNav): Promise<void>
  /**
   * Push an event to this module's renderer half — the subscribe verb the
   * request/response bridge does not have. The source module id is stamped
   * from this host's scope, so only this module's `RendererHost.subscribe`
   * receives it; an empty or over-long topic throws. It rides the Studio's
   * `extension.events` stream: fan-out reaches every client following it,
   * ordering is FIFO per module, and nothing is replayed to a client that
   * connects later (shared/modules/events.ts). The payload must be JSON.
   */
  emit(topic: string, payload?: unknown): void
}

export type MainKernel = {
  /** A scoped host for the given module. Shares the kernel's registries. */
  hostFor(moduleId: string): MainHost
  /** The methods a module declares, in registration order. Empty for one that declares none or is not loaded. */
  declaredMethods(moduleId: string): ReadonlyArray<{ name: string; access: ModuleMethodAccess }>
  /**
   * Call a module's declared method, as `extension.read` / `extension.operate` do:
   * the module's answer (its result or its own refusal), or the host's
   * refusal. Rejects when the handler throws or answers something not JSON.
   */
  callModuleMethod(request: ModuleMethodCallRequest): Promise<ModuleMethodCallOutcome>
  /**
   * One host call an extension's frame made (`extension.call`): checked
   * against the method's row, the extension's approval and `invoker`, the
   * connection whose client drew the frame, then carried out here (a client
   * method is only admitted). Refusals are answers.
   */
  callFrameMethod(request: ExtensionFrameCallRequest): Promise<StudioExtensionCallAnswer>
  /** Module-contributed Studio gateway tools, in registration order. */
  mcpToolRegistrations(): ReadonlyArray<McpToolContribution>
  startupHooks(): ReadonlyArray<StartupHook>
  shutdownBeginHooks(): ReadonlyArray<ShutdownBeginHook>
  shutdownHooks(): ReadonlyArray<ShutdownHook>
  sidecars(): ReadonlyArray<SidecarSpec>
  /** Live status per registered sidecar, in registration order. */
  sidecarStatuses(): ReadonlyArray<SidecarRuntimeStatus>
  /** Run all registered startup hooks (in registration order), isolating failures. */
  runStartup(): Promise<void>
  /** Run startup hooks owned by a live-loaded module after the app has started. */
  runStartupForModule(moduleId: string): Promise<void>
  /** Run all registered shutdown-begin hooks (registration order), isolating failures. */
  runShutdownBegin(): Promise<void>
  /** Run all registered shutdown hooks (reverse registration order), isolating failures. */
  runShutdown(): Promise<void>
  /** Run a module's shutdown hooks and remove its tracked services, sidecars, methods and tools. */
  unregisterModule(moduleId: string): Promise<void>
  /** True once the app-level startup hook pipeline has run and before shutdown. */
  isStarted(): boolean
  /**
   * Infrastructure-only notification entry: stamps `sourceModuleId`, applies
   * flood bounding, buffers, and delivers to the clients. Module code never sees the kernel —
   * it emits through its scoped host's `notify`, which delegates here with the
   * host's own id. The kernel is also how host-level diagnostics (e.g.
   * third-party entry.main launch failures) are attributed to the failing
   * module's identity.
   */
  emitNotification(sourceModuleId: string, input: ModuleNotifyInput): void
  /** Recent notifications (bounded), newest last. The kernel's diagnostics record. */
  recentNotifications(): ReadonlyArray<ModuleNotificationDelivery>
  /**
   * Infrastructure-only event entry, the twin of `emitNotification`: stamps
   * `sourceModuleId` and `emittedAt`, then delivers. Module code never sees the
   * kernel — it emits through its scoped host's `emit`. Nothing is buffered:
   * module events are signals, not diagnostics (see shared/modules/events.ts).
   */
  emitModuleEvent(sourceModuleId: string, topic: string, payload?: unknown): void
  /**
   * Hand the kernel the extensions whose code runs in a worker process of its
   * own (src/server/extensions/workers): their methods and MCP tools are the
   * worker's, and a call to one starts it when it is not running.
   */
  attachWorkers(port: KernelWorkerPort): void
  /** The host's gate for one of an extension's `studio` methods, as whoever the code running now serves. */
  gateHostMethod(moduleId: string, method: string): ExtensionHostDecision
  /** The permissions an extension's approval holds now; null when it is not loaded here or not approved as it is. */
  extensionGrant(moduleId: string): readonly string[] | null
  /** Why `names` would collide with a gateway tool or another module's, or null when they do not. */
  mcpToolNameProblem(moduleId: string, names: readonly string[]): string | null
}

/**
 * The extensions whose code runs in a worker process. The kernel asks it for
 * what such an extension serves, rather than holding its registrations itself.
 */
export type KernelWorkerPort = {
  /** Whether `moduleId`'s code runs in a worker. */
  serves(moduleId: string): boolean
  /** One call of its method, starting the worker first when it is not running. */
  callMethod(request: ModuleMethodCallRequest): Promise<ModuleMethodCallOutcome>
  /** The methods its worker declared when it last ran. */
  declaredMethods(moduleId: string): ReadonlyArray<{ name: string; access: ModuleMethodAccess }>
  /** The MCP tools of every worker extension, advertised whether or not it runs now. */
  mcpTools(): ReadonlyArray<{ moduleId: string; registration: McpToolRegistration }>
}

/**
 * A method's answer, checked: its result must be JSON, and a refusal of its
 * own must carry a code and words. Throws for anything else.
 */
export function settleMethodAnswer(
  moduleId: string,
  method: string,
  answer: unknown,
): Extract<ModuleMethodCallOutcome, { ok: true }> {
  const given = answer as { ok?: unknown; result?: unknown; code?: unknown; message?: unknown } | null | undefined
  if (given?.ok === true) {
    const problem = given.result === undefined ? null : moduleEventPayloadProblem(given.result, 'result')
    if (problem)
      throw new Error(copy.main.moduleHost.mainHost.extensionMethodAnsweredAResult(moduleId, method, problem))
    return { ok: true, answer: { ok: true, result: (given.result ?? null) as never } }
  }
  if (given?.ok === false && typeof given.code === 'string' && typeof given.message === 'string') {
    return { ok: true, answer: { ok: false, code: given.code, message: given.message } }
  }
  throw new Error(copy.main.moduleHost.mainHost.extensionMethodAnsweredNeitherOk(moduleId, method))
}

/** One call of a module's method, as the Studio protocol carries it. */
export type ModuleMethodCallRequest = {
  moduleId: string
  method: string
  /** The entry it came through: `extension.read` or `extension.operate`. */
  access: ModuleMethodAccess
  /** What the client sent, for the method's validator. */
  params: unknown
  clientId: string
  /** An operate's command id, already namespaced by the client. */
  commandId?: string
  /** Who sent it: the handler runs on their behalf. Never assumed: a caller names it. */
  invoker: ExtensionInvoker
  /**
   * How long a worker has to answer, when not the usual 30 seconds: only
   * BuildDog's own callers set it (a speech provider's `transcribe` takes
   * longer), never a client.
   */
  timeoutMs?: number
}

/** What a call came to: the module's answer, or why the host refused it before the module heard it. */
export type ModuleMethodCallOutcome =
  | { ok: true; answer: ModuleMethodAnswer<ModuleMethodContract> }
  | { ok: false; code: 'extension_unavailable' | 'extension_method_unknown' | 'invalid_params'; message: string }

export type MainKernelOptions = {
  /** Sends one module event to every client following `extension.events`. Absent in tests. */
  deliverModuleEvent?: (event: ModuleEventEnvelope) => void
  /**
   * Sends one log row to every attached client (shared/modules/notifications.ts).
   * Absent, notifications are only buffered, and `supports('notifications')`
   * answers false: a module must be able to tell that nobody will see them.
   */
  deliverModuleNotification?: (notification: ModuleNotificationDelivery) => void
  /** Clock override for flood-bound tests. */
  now?: () => number
  /**
   * Resolves a module id to its manifest, for the permission checks a
   * registration makes. The kernel has no manifest knowledge of its own;
   * load-modules passes its registry.
   */
  resolveModuleManifest?: (moduleId: string) => CapabilityManifest | undefined
  /**
   * Whether a module's main half is loaded now, so a call to one that runs
   * and declares nothing is told apart from a call to one that is not
   * running. Absent, a module is running when it declares a method.
   */
  isModuleActive?: (moduleId: string) => boolean
  /**
   * Whether a module runs here at all: its main half loaded, or (an
   * extension with surfaces only) its manifest. What a frame's call checks.
   * Absent, a module runs when its manifest resolves.
   */
  isModulePresent?: (moduleId: string) => boolean
  /**
   * Resolves a module id to its root directory on disk, for containment-
   * checking the skill directories it registers. Third-party modules have one
   * (the install folder); bundled modules do not, and pass absolute paths.
   */
  resolveModuleRoot?: (moduleId: string) => string | undefined
  /** Skill registry override. Defaults to the real one in builtin-skills.ts. */
  skillRegistry?: ModuleSkillHostRegistry
  /**
   * The Studio gateway's own tool names, read at each registration. A module
   * tool that would collide with one (same name as an MCP client files it, or
   * a name in the shell's own families) is a registration error naming the
   * core tool, rather than a tool the gateway silently does not serve.
   * Absent (tests, a host with no gateway) only module-vs-module is checked.
   */
  coreMcpToolNames?: () => Iterable<string>
  /**
   * The file digests a third-party module was verified with at discovery, for
   * `getAssetPath`: only a listed file resolves, and only while its bytes
   * still match. Bundled modules have none and resolve nothing.
   */
  resolveModuleVerifiedFiles?: (moduleId: string) => ModuleFileDigests | undefined
  /** The MCP tools an installed extension's extension.json declares, which are all it may register. */
  resolveDeclaredMcpTools?: (moduleId: string) => readonly ExtensionMcpToolContribution[] | undefined
  /**
   * The permissions an extension's approval holds now, read at every call: null
   * when it is not approved as it is (an update waiting for approval, an
   * uninstall). Absent (tests), its manifest's permissions.
   */
  resolveExtensionGrant?: (moduleId: string) => readonly string[] | null
  /** Folders a frame's `files.*` may never reach, even inside a workspace (Studio's data, the installed extensions). */
  frameFileExclusions?: () => readonly string[]
  /** A person's save in a custom text editor meets the extensions' save hooks here (`ExtensionFrameCallDeps.editorSaveHooks`). */
  frameEditorSaveHooks?: ExtensionFrameCallDeps['editorSaveHooks']
  /**
   * What an extension's frame calls are held to (extension-frame-grant.ts):
   * its approval's permissions as they stand now, pinned to those its
   * document was built under, or null when it is not an approved, switched-on
   * extension. Absent (tests), the extensions the kernel was started with.
   */
  resolveFrameGrant?: (moduleId: string, frame: string) => { grant: readonly string[]; outdated: boolean } | null
  /**
   * Show one of a module's panels in a window (`MainHost.openPanel`): the
   * module and its request, already checked for shape, size and rate here.
   * Absent (a host with no windows, tests), `openPanel` answers that nothing
   * was revealed and `supports('open-panel')` answers false.
   */
  openExtensionPanel?: (request: ExtensionPanelOpenOrder) => Promise<ExtensionPanelOpenAnswer>
  /**
   * The extensions' hidden pages (`MainHost.hiddenPage`), run by the desktop
   * shell where there is one (server/extensions/hidden-pages/). Absent (a
   * host with no shell, tests), every call is refused `unavailable` and
   * `supports('hiddenPages')` answers false.
   */
  hiddenPages?: HiddenPagesPort
  /**
   * Keep the sidebar list that a module's worker set for one of its frame
   * doors (`MainHost.setDoorNav`), and send it to every client that follows
   * the door. Answers why it was refused: a door that does not say
   * `sidebarFromWorker`, or a list that `studio.nav.set` would refuse. Absent
   * (tests, a host with no clients), the list is checked and goes nowhere.
   */
  publishDoorNav?: (order: { moduleId: string; doorId: string; nav: ExtensionDoorNav }) => string | null
  /**
   * Each extension's budget for its own panel opens, when the host keeps it
   * outside the kernel, so it outlives a reload. Absent, the kernel keeps its own.
   */
  panelOpenBudgets?: PanelOpenBudgets
}

/** One `openPanel`, with the module that asked stamped on it. */
export type ExtensionPanelOpenOrder = {
  moduleId: string
  panel?: string
  workspaceId?: string
  args?: JsonValue
  /** Open it behind, never in front: neither an agent's tool call nor a window's call set it off. */
  background?: true
  /** A call from the person's own window set it off, so their being busy there does not hold it behind. */
  personAsked?: true
}

/** What showing a panel came to: whether it is on screen, or why it was refused. */
export type ExtensionPanelOpenAnswer =
  { ok: true; revealed: boolean; panel: string } | { ok: false; code: string; message: string }

// Flood bounds: a module may emit at most this many notifications per window;
// an emission identical to the module's previous one inside the window is
// dropped as a repeat. Both protect the channel from a misbehaving module.
const NOTIFICATION_RATE_WINDOW_MS = 10_000
const NOTIFICATION_RATE_MAX_PER_WINDOW = 20
const NOTIFICATION_BUFFER_LIMIT = 50

type ModuleNotificationFloodState = {
  emittedAt: number[]
  lastKey: string
  lastAt: number
  warnedDropAt: number
}

type SidecarEntry = {
  spec: SidecarSpec
  moduleId: string
  lifecycle?: SidecarLifecycle
  /** Kernel-observed state; lifecycle.status() overrides it when provided. */
  state: SidecarRunState
  error?: string
  /** In-flight start, so concurrent start() calls share one spawn. */
  pendingStart?: Promise<void>
  startEnv?: Record<string, string>
}

type HookEntry<T> = {
  moduleId: string
  hook: T
}

type ServiceEntry = {
  moduleId: string
  value: unknown
}

/** One load of a module: the host it was handed, and whether switching it off has retired that host. */
type ModuleLoad = { generation: number; retired: () => boolean }

// The service's own stop behind each guarded one that a service handed back.
// A function that a service answers is its stop (`watch.()`, `onChanged.()`),
// and the guarded one passes the gate, which refuses it once the extension's
// approval is gone or narrowed. The host stops what a worker subscribed to
// when the worker ends, whatever its approval says by then, so it calls the
// service's own stop instead (worker-session.ts). Nothing an extension runs
// can reach this map: its code runs in a process of its own.
const serviceStops = new WeakMap<object, () => unknown>()

/**
 * The service's own stop behind `stop`, a function that a guarded service
 * handed back, with no gate in front of it; null for anything else. For the
 * host's own cleanup alone, never to answer an extension.
 */
export function serviceStopOf(stop: unknown): (() => unknown) | null {
  return typeof stop === 'function' ? (serviceStops.get(stop) ?? null) : null
}

// The key the storage service is provided under (service-tokens.ts'
// ModuleStorageToken, and the SDK's private token behind getModuleStorage).
// Spelled out here because service-tokens.ts imports this file.
const MODULE_STORAGE_SERVICE_KEY = 'core.module-storage'
// The first-party service behind `getWorkspaceGitInfo` (WorkspaceGitInfoToken).
export const WORKSPACE_GIT_INFO_SERVICE_KEY = 'core.workspace-git-info'
// The first-party mirror of the renderer's module app state (ModuleAppStateToken).
export const MODULE_APP_STATE_SERVICE_KEY = 'core.module-app-state'

type ModuleAppStateReader = {
  get(moduleId: string): Readonly<Record<string, unknown>>
  subscribe(moduleId: string, listener: (values: Readonly<Record<string, unknown>>) => void): () => void
}

export function createMainKernel(options: MainKernelOptions = {}): MainKernel {
  // Declared methods, per module, in registration order.
  const methods = new Map<string, Map<string, ModuleMethodRegistration>>()
  // name -> owning module + registration; insertion order is the gateway's
  // listing order.
  const mcpTools = new Map<string, { owner: string; registration: McpToolRegistration }>()
  const services = new Map<string, ServiceEntry>()
  let startupHooks: HookEntry<StartupHook>[] = []
  let shutdownBeginHooks: HookEntry<ShutdownBeginHook>[] = []
  let shutdownHooks: HookEntry<ShutdownHook>[] = []
  const sidecarEntries = new Map<string, SidecarEntry>()
  // App-state watches per module, so unloading a module stops its callbacks.
  const appStateWatches = new Map<string, Set<() => void>>()
  const appStateReader = (): ModuleAppStateReader | undefined => {
    const reader = services.get(MODULE_APP_STATE_SERVICE_KEY)?.value as Partial<ModuleAppStateReader> | undefined
    return typeof reader?.get === 'function' && typeof reader.subscribe === 'function'
      ? (reader as ModuleAppStateReader)
      : undefined
  }
  const skillRegistry = options.skillRegistry ?? defaultSkillRegistry
  const now = options.now ?? Date.now
  const recent: ModuleNotificationDelivery[] = []
  // Ids are unique per kernel: a window reading the recent backlog after a live
  // delivery dedupes on them. The prefix keeps two runs of the app apart, since
  // a window's log persists across them.
  const notificationIdPrefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  let notificationSeq = 0
  const floodStateByModule = new Map<string, ModuleNotificationFloodState>()
  let started = false
  let workers: KernelWorkerPort | null = null
  // Each module's budget for its own panel opens (PANEL_OPEN_RATE_LIMIT), kept across its reloads.
  // The app's `extension.open` keeps budgets of its own, so no agent can use this one up.
  const panelOpenBudgets = options.panelOpenBudgets ?? createPanelOpenBudgets(now)

  function registerMethods(moduleId: string, batch: ModuleMethodRegistrations): void {
    if (batch === null || typeof batch !== 'object' || Array.isArray(batch)) {
      throw new Error(copy.main.moduleHost.mainHost.extensionDeclaresItsMethodsAs(moduleId))
    }
    const own = methods.get(moduleId)
    const entries = Object.entries(batch)
    for (const [name, registration] of entries) {
      if (!isModuleMethodName(name)) {
        throw new Error(copy.main.moduleHost.mainHost.extensionMethodIsNotA(moduleId, name))
      }
      if (own?.has(name)) throw new Error(copy.main.moduleHost.mainHost.extensionAlreadyDeclares(moduleId, name))
      const access = (registration as { access?: unknown } | null)?.access
      if (access !== 'read' && access !== 'operate') {
        throw new Error(copy.main.moduleHost.mainHost.extensionMethodMustSayIts(moduleId, name))
      }
      if (typeof registration.params !== 'function') {
        throw new Error(copy.main.moduleHost.mainHost.extensionMethodHasNoParams(moduleId, name))
      }
      if (typeof registration.handler !== 'function') {
        throw new Error(copy.main.moduleHost.mainHost.extensionMethodHasNoHandler(moduleId, name))
      }
    }
    const next = own ?? new Map<string, ModuleMethodRegistration>()
    for (const [name, registration] of entries) next.set(name, registration)
    methods.set(moduleId, next)
  }

  /** The host's gate, for an extension; the app's own modules pass. */
  function gate(
    moduleId: string,
    method: string,
    requirement: ExtensionHostRequirement | undefined,
    invoker: ExtensionInvoker = currentInvoker(),
  ): ExtensionHostDecision {
    if (!isThirdParty(moduleId)) return { ok: true }
    const grant = options.resolveExtensionGrant
      ? options.resolveExtensionGrant(moduleId)
      : (options.resolveModuleManifest?.(moduleId)?.permissions ?? [])
    return gateExtensionHostCall({ extensionId: moduleId, method, requirement, grant, invoker })
  }

  // A frame's host calls, against the same services the worker reaches.
  const frameCalls = createExtensionFrameCalls({
    // The approvals as they stand now where the server says so; otherwise
    // (tests) the extensions this kernel was started with.
    grantOf: (moduleId, frame) => {
      if (options.resolveFrameGrant) return options.resolveFrameGrant(moduleId, frame)
      const present = options.isModulePresent
        ? options.isModulePresent(moduleId)
        : options.resolveModuleManifest?.(moduleId) !== undefined
      if (!isThirdParty(moduleId) || !present) return null
      const grant = options.resolveExtensionGrant
        ? options.resolveExtensionGrant(moduleId)
        : (options.resolveModuleManifest?.(moduleId)?.permissions ?? [])
      return grant === null ? null : { grant, outdated: false }
    },
    service: (key) => services.get(key)?.value,
    callModuleMethod: (request) => callModuleMethod(request),
    emitNotification,
    appState: () => services.get(MODULE_APP_STATE_SERVICE_KEY)?.value as ModuleAppStateMirror | undefined,
    fileExclusions: () => options.frameFileExclusions?.() ?? [],
    ...(options.frameEditorSaveHooks ? { editorSaveHooks: options.frameEditorSaveHooks } : {}),
  })

  // A call that runs in place of a Studio action is watched, so the
  // extension's log says when the window ran Studio's own instead.
  function callModuleMethod(asked: ModuleMethodCallRequest): Promise<ModuleMethodCallOutcome> {
    // The window's token for a replacing call rides the invoker, not the params.
    const request = withReplacementCall(asked)
    return watchReplacementCall(request, () => callModuleMethodNow(request))
  }

  async function callModuleMethodNow(request: ModuleMethodCallRequest): Promise<ModuleMethodCallOutcome> {
    const own = methods.get(request.moduleId)
    const active = options.isModuleActive ? options.isModuleActive(request.moduleId) : own !== undefined
    if (!active || request.moduleId.startsWith('@')) {
      return {
        ok: false,
        code: 'extension_unavailable',
        message: copy.main.moduleHost.mainHost.extensionIsNotRunningOn(request.moduleId),
      }
    }
    if (workers?.serves(request.moduleId)) return workers.callMethod(request)
    const registration = own?.get(request.method)
    if (!registration) {
      return {
        ok: false,
        code: 'extension_method_unknown',
        message: copy.main.moduleHost.mainHost.extensionDeclaresNoMethod(request.moduleId, request.method),
      }
    }
    if (registration.access !== request.access) {
      return {
        ok: false,
        code: 'extension_method_unknown',
        message: copy.main.moduleHost.mainHost.extensionDeclaresMethodAs(
          request.moduleId,
          request.method,
          registration.access,
        ),
      }
    }
    // Everything the extension's code does for this call runs as whoever sent
    // it: its params validator as well as its handler, since either may call
    // into the host.
    const ran = await runAsInvoker(request.invoker, async () => {
      const parsed = registration.params(request.params)
      if (!parsed.ok) return { parsed }
      const context: ModuleMethodContext = {
        clientId: request.clientId,
        ...(request.commandId === undefined ? {} : { commandId: request.commandId }),
      }
      return { parsed, answer: await registration.handler(parsed.params, context) }
    })
    if (!ran.parsed.ok) {
      const parsed = ran.parsed
      return {
        ok: false,
        code: 'invalid_params',
        message:
          typeof parsed.message === 'string' && parsed.message
            ? parsed.message
            : copy.main.moduleHost.mainHost.extensionRefusedTheParamsOf(request.moduleId, request.method),
      }
    }
    return settleMethodAnswer(request.moduleId, request.method, ran.answer)
  }

  function emitNotification(sourceModuleId: string, input: ModuleNotifyInput): void {
    const validated = validateModuleNotifyInput(input)
    if (!validated.ok) {
      throw new Error(copy.main.moduleHost.mainHost.extension(sourceModuleId, validated.message))
    }
    const emittedAt = now()
    if (!passesFloodBound(sourceModuleId, validated, emittedAt)) return
    const notification: ModuleNotificationDelivery = {
      id: `${notificationIdPrefix}-${(notificationSeq += 1)}`,
      sourceModuleId,
      sourceModuleName: options.resolveModuleManifest?.(sourceModuleId)?.displayName?.trim() || sourceModuleId,
      severity: validated.severity,
      title: validated.title,
      body: validated.body,
      ...(validated.target ? { target: validated.target } : {}),
      emittedAt,
    }
    recent.push(notification)
    if (recent.length > NOTIFICATION_BUFFER_LIMIT) recent.splice(0, recent.length - NOTIFICATION_BUFFER_LIMIT)
    // Best effort, like an event: a client that cannot be reached does not
    // make the module's notify throw. The row is still in the backlog.
    try {
      options.deliverModuleNotification?.({ ...notification })
    } catch (error) {
      console.warn(`[modules] could not deliver a notification from "${sourceModuleId}":`, error)
    }
  }

  function emitModuleEvent(sourceModuleId: string, topic: string, payload?: unknown): void {
    const validated = validateModuleEventTopic(topic)
    if (!validated.ok) {
      throw new Error(copy.main.moduleHost.mainHost.extension(sourceModuleId, validated.message))
    }
    // A payload no client could receive is the module's mistake, and it hears
    // about it here, from its own `emit`. Checked once, whether or not any
    // client is following, because the delivery that follows is best effort
    // per client and swallows a failed send.
    if (payload !== undefined) {
      const problem = moduleEventPayloadProblem(payload)
      if (problem) {
        throw new Error(
          copy.main.moduleHost.mainHost.extensionEmittedAPayloadThat(sourceModuleId, validated.topic, problem),
        )
      }
    }
    // Deliberately unbuffered and unbounded: a dropped event makes a
    // subscriber wrong, where a dropped notification only costs a message.
    options.deliverModuleEvent?.({
      sourceModuleId,
      topic: validated.topic,
      ...(payload === undefined ? {} : { payload }),
      emittedAt: now(),
    })
  }

  function passesFloodBound(
    moduleId: string,
    payload: Pick<ModuleNotification, 'severity' | 'title' | 'body' | 'target'>,
    emittedAt: number,
  ): boolean {
    const state = floodStateByModule.get(moduleId) ?? { emittedAt: [], lastKey: '', lastAt: 0, warnedDropAt: 0 }
    floodStateByModule.set(moduleId, state)
    const windowStart = emittedAt - NOTIFICATION_RATE_WINDOW_MS
    state.emittedAt = state.emittedAt.filter((at) => at > windowStart)

    // The door is part of what was said: the same words about two different
    // targets are two rows, not a repeat.
    const key = JSON.stringify([
      payload.severity,
      payload.title,
      payload.body ?? '',
      payload.target?.surfaceId ?? '',
      payload.target?.viewId ?? '',
    ])
    const isRepeat = key === state.lastKey && state.lastAt > windowStart
    const isOverRate = state.emittedAt.length >= NOTIFICATION_RATE_MAX_PER_WINDOW
    if (isRepeat || isOverRate) {
      if (state.warnedDropAt <= windowStart) {
        state.warnedDropAt = emittedAt
        console.warn(
          `[modules] dropping notifications from "${moduleId}" (${isOverRate ? 'rate cap reached' : 'identical repeat'}).`,
        )
      }
      return false
    }

    state.emittedAt.push(emittedAt)
    state.lastKey = key
    state.lastAt = emittedAt
    return true
  }

  function sidecarHandleOf(entry: SidecarEntry): SidecarHandle {
    return {
      start: (startOptions) => startSidecar(entry, startOptions),
      stop: () => stopSidecar(entry),
      status: () => sidecarStatusOf(entry),
    }
  }

  async function startSidecar(entry: SidecarEntry, startOptions?: SidecarStartOptions): Promise<void> {
    const lifecycle = entry.lifecycle
    if (!lifecycle) {
      throw new Error(copy.main.moduleHost.mainHost.sidecarWasRegisteredWithoutA(entry.spec.id))
    }
    if (startOptions?.env) entry.startEnv = startOptions.env
    if (entry.state === 'running') return
    if (entry.pendingStart) return entry.pendingStart
    entry.state = 'starting'
    entry.error = undefined
    entry.pendingStart = (async () => {
      try {
        await lifecycle.start(startOptions ?? (entry.startEnv ? { env: entry.startEnv } : undefined))
        entry.state = 'running'
      } catch (err) {
        entry.state = 'failed'
        entry.error = err instanceof Error ? err.message : String(err)
        emitNotification(entry.moduleId, {
          severity: 'error',
          title: copy.main.moduleHost.mainHost.sidecarFailedToStart(entry.spec.id),
          body: entry.error,
        })
        throw err
      } finally {
        entry.pendingStart = undefined
        entry.startEnv = undefined
      }
    })()
    return entry.pendingStart
  }

  async function stopSidecar(entry: SidecarEntry): Promise<void> {
    if (!entry.lifecycle) return
    if (entry.pendingStart) {
      try {
        await entry.pendingStart
      } catch {
        if (sidecarState(entry) !== 'running') return
      }
    }
    const current = sidecarState(entry)
    if (current !== 'starting' && current !== 'running') return
    try {
      await entry.lifecycle.stop()
      entry.state = 'stopped'
      entry.error = undefined
    } catch (err) {
      entry.state = 'failed'
      entry.error = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  function sidecarState(entry: SidecarEntry): SidecarRunState {
    return entry.lifecycle?.status?.().state ?? entry.state
  }

  function sidecarStatusOf(entry: SidecarEntry): SidecarRuntimeStatus {
    const delegated = entry.lifecycle?.status?.()
    return {
      id: entry.spec.id,
      moduleId: entry.moduleId,
      kind: entry.spec.kind,
      description: entry.spec.description,
      state: delegated?.state ?? entry.state,
      error: delegated ? delegated.error : entry.error,
    }
  }

  function isThirdParty(moduleId: string): boolean {
    return options.resolveModuleManifest?.(moduleId)?.source === 'third-party'
  }

  // The service ACL: a third-party module reaches the host through the tokens
  // the SDK publishes, never through the app-internal singletons first-party
  // modules share (the terminal runtime, token stores, the workspace
  // registry). A service another third-party module provides is theirs to
  // share. Refused keys throw even when nothing provides them, so a probe
  // cannot learn which internals exist.
  function assertServiceVisible(moduleId: string, key: string): void {
    if (!isThirdParty(moduleId) || THIRD_PARTY_SERVICE_KEYS.has(key)) return
    const provider = services.get(key)?.moduleId
    if (provider !== undefined && isThirdParty(provider)) return
    throw new Error(copy.main.moduleHost.mainHost.serviceIsNotAvailableTo(key))
  }

  // Each service a third-party module was handed, by the object, its key, the
  // module and the load: one view per load, so a module sees the same object each
  // time, and the view one load kept stops when that load is switched off
  // while the next load's works.
  const callerViews = new WeakMap<object, Map<string, unknown>>()

  /**
   * The service as one load of `moduleId` reaches it: as is for a first-party
   * module; for a third-party one, a facade of its own that cannot be written
   * to, whose methods refuse every call once that load is switched off, and,
   * for a service that names a module, a call naming any module but this one.
   *
   * A facade, not a view onto the service: a proxy forwards whatever it has no
   * trap for, and `Object.getOwnPropertyDescriptor` on one handed back the
   * service's own unguarded method. The facade holds no reference a module can
   * reach but its guarded functions. What those hand back that can be called
   * (a function, or a plain object of them, now or once a promise settles) is
   * guarded the same way, as is an object the service holds as a member.
   */
  function asCaller<T>(moduleId: string, key: string, value: T, load: ModuleLoad): T {
    if (!isThirdParty(moduleId)) return value
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
    const target = value as object
    let views = callerViews.get(target)
    if (!views) {
      views = new Map()
      callerViews.set(target, views)
    }
    const viewKey = `${key}\u0000${moduleId}\u0000${load.generation}`
    const known = views.get(viewKey)
    if (known !== undefined) return known as T
    const view = guardedServiceView(moduleId, key, target, load, MODULE_ID_FIRST_SERVICE_KEYS.has(key))
    views.set(viewKey, view)
    return view as T
  }

  // A guarded stand-in for a service, or for what one hands back: every
  // callable reached through it checks the load and, where `pinned`, that
  // its first argument is the module itself.
  //
  // For a Studio service, every callable is also a host method with a row in
  // the table and passes the host's gate at each call, as whoever invoked the
  // code calling it then and while the extension is approved: the service's
  // own methods (`methods`), and what they hand back (`returns`, by the path
  // from the method: `attach.send`, and `()` for a function, as `watch.()`).
  // A callable without a row is refused. A service another extension provides
  // is that extension's, and is not Studio's to gate.
  function guardedServiceView(moduleId: string, key: string, root: object, load: ModuleLoad, pinned: boolean) {
    const readOnly = (): never => {
      throw new Error(copy.main.moduleHost.mainHost.extensionCannotChangeService(moduleId, key))
    }
    const service = extensionHostService(key)
    // Where a callable sits: its path, and whether the gate holds it (a Studio service).
    type Place = { path: string; gated: boolean }
    const rowOf = (path: string): ExtensionHostRequirement | undefined => {
      const [method, ...rest] = path.split('.')
      if (!service || !method) return undefined
      if (rest.length === 0) return Object.hasOwn(service.methods, method) ? service.methods[method] : undefined
      const returned = service.returns?.[method]
      const member = rest.join('.')
      return returned && Object.hasOwn(returned, member) ? returned[member] : undefined
    }
    // One guarded stand-in per member, the object it is called on, its place
    // and whether its first argument is held to the module, so a member read
    // twice is the same one (a class's method is shared by every instance,
    // and each instance's is its own).
    const guarded = new WeakMap<object, Map<string, WeakMap<object, unknown>>>()
    const unbound = {}
    const cacheFor = (self: unknown, place: Place, pinFirst: boolean): WeakMap<object, unknown> => {
      const owner = typeof self === 'object' && self !== null ? self : unbound
      let byPlace = guarded.get(owner)
      if (!byPlace) guarded.set(owner, (byPlace = new Map()))
      const slot = `${place.gated ? 'g' : 'u'}\u0000${place.path}\u0000${pinFirst ? 1 : 0}`
      let cache = byPlace.get(slot)
      if (!cache) byPlace.set(slot, (cache = new WeakMap()))
      return cache
    }
    const live = () => {
      if (load.retired())
        throw new Error(copy.main.moduleHost.mainHost.switchedOffNoLongerReachesService(moduleId, key))
    }
    const child = (place: Place, member: string): Place => ({
      path: place.path ? `${place.path}.${member}` : member,
      gated: place.gated,
    })

    function guardFunction(fn: (...given: unknown[]) => unknown, self: unknown, place: Place, pinFirst: boolean) {
      return (...args: unknown[]) => {
        live()
        if (place.gated) {
          const requirement = rowOf(place.path)
          const decision = gate(moduleId, `${key}.${place.path}`, requirement)
          if (!decision.ok) return refuseExtensionHostCall(requirement, decision)
        }
        if (pinFirst && args[0] !== moduleId) {
          throw new Error(copy.main.moduleHost.mainHost.extensionCalledServiceAsModule(moduleId, key, String(args[0])))
        }
        // What it hands the host to call back later is called back on behalf
        // of whoever set this call off (the person, for its own work), never
        // as whoever the host happens to be serving when it delivers.
        const handed = args.map((arg) => (typeof arg === 'function' ? boundToRegistrant(arg as never) : arg))
        return guardResult(fn.apply(self, handed), place)
      }
    }

    // What a call at `place` hands back: a capability is guarded, data is passed through.
    function guardResult(result: unknown, place: Place): unknown {
      if (result instanceof Promise) return result.then((settled) => guardResult(settled, place))
      if (typeof result === 'function') {
        const guarded = guardMember(result, undefined, { ...place, path: `${place.path}.()` }, false) as object
        serviceStops.set(guarded, result as () => unknown)
        return guarded
      }
      if (isCapability(result)) return guardMember(result, undefined, place, false)
      return result
    }

    function guardMember(member: unknown, self: unknown, place: Place, pinFirst: boolean): unknown {
      if (member === null || (typeof member !== 'object' && typeof member !== 'function')) return member
      const cache = cacheFor(self, place, pinFirst)
      const known = cache.get(member)
      if (known !== undefined) return known
      const made =
        typeof member === 'function'
          ? guardFunction(member as (...given: unknown[]) => unknown, self, place, pinFirst)
          : facadeOf(member, place, false)
      cache.set(member, made)
      return made
    }

    function facadeOf(target: object, place: Place, pinFirst: boolean): object {
      const facade = Object.create(null) as Record<PropertyKey, unknown>
      for (const property of memberNames(target)) {
        const at = child(place, String(property))
        Object.defineProperty(facade, property, {
          enumerable: true,
          get: () => {
            const member: unknown = Reflect.get(target, property, target)
            if (typeof member === 'function') return guardMember(member, target, at, pinFirst)
            // An object it holds is reached through a facade of its own,
            // whatever it holds; a value or a list is read as it is now.
            if (member !== null && typeof member === 'object' && !Array.isArray(member) && !ArrayBuffer.isView(member))
              return guardMember(member, target, at, false)
            return member
          },
          set: readOnly,
        })
      }
      return Object.freeze(facade)
    }

    // A service that is itself a function is that function, guarded.
    const top: Place = { path: '', gated: service !== undefined }
    return typeof root === 'function' ? guardMember(root, undefined, top, pinned) : facadeOf(root, top, pinned)
  }

  // A module asset by path: a module-relative path with no traversal, then
  // only a verified file, held to the bytes it was verified with.
  function resolveAssetPath(moduleId: string, relativePath: string): string {
    if (
      typeof relativePath !== 'string' ||
      !relativePath ||
      relativePath.startsWith('/') ||
      /[\\\0?#]/.test(relativePath) ||
      relativePath.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error(copy.main.moduleHost.mainHost.extensionAssetPathMustBe(moduleId, relativePath))
    }
    const root = options.resolveModuleRoot?.(moduleId)
    const verified = options.resolveModuleVerifiedFiles?.(moduleId)
    if (!root || !verified) {
      throw new Error(copy.main.moduleHost.mainHost.extensionHasNoVerifiedFiles(moduleId, relativePath))
    }
    const expected = verified[relativePath]
    if (expected === undefined) {
      throw new Error(copy.main.moduleHost.mainHost.isNotAmongModuleS(relativePath, moduleId))
    }
    const candidate = resolveContainedPath(root, relativePath, copy.main.moduleHost.mainHost.assetPath)
    const realRoot = realpathSync(root)
    const real = realpathSync(candidate)
    const within = relative(realRoot, real)
    if (!within || within.startsWith('..') || isAbsolute(within)) {
      throw new Error(copy.main.moduleHost.mainHost.extensionAssetResolvesOutsideThe(moduleId, relativePath))
    }
    if (createHash('sha256').update(readFileSync(real)).digest('hex') !== expected) {
      throw new Error(copy.main.moduleHost.mainHost.extensionAssetChangedAfterIt(moduleId, relativePath))
    }
    return real
  }

  // A module's load, counted: switching a module off (`unregisterModule`)
  // retires every host handed to its earlier loads. A main half that kept its
  // host past its shutdown hooks (a timer, a watcher, a promise still
  // settling) then says nothing more to clients and registers nothing more,
  // so a module switched off is off; switched on again, it gets a new host.
  // A retired host's every call to the host's services is refused too, and so
  // is every call through a service it was handed before (`asCaller`).
  const loadGenerations = new Map<string, number>()

  function hostFor(moduleId: string): MainHost {
    const generation = loadGenerations.get(moduleId) ?? 0
    const retired = (): boolean => (loadGenerations.get(moduleId) ?? 0) !== generation
    const live = scopedHostFor(moduleId, { generation, retired })
    const refuseRetired = (): void => {
      if (retired()) throw new Error(copy.main.moduleHost.mainHost.switchedOffNoLongerTakesRegistrations(moduleId))
    }
    const refuseUse = (): void => {
      if (retired()) throw new Error(copy.main.moduleHost.mainHost.switchedOffNoLongerReachesServices(moduleId))
    }
    // The host's gate for one of its own methods (EXTENSION_MAIN_HOST_METHODS).
    const enforce = (name: keyof typeof EXTENSION_MAIN_HOST_METHODS): void => {
      const decision = gate(moduleId, name, EXTENSION_MAIN_HOST_METHODS[name])
      if (!decision.ok) throw new ExtensionHostRefusal(decision.code, decision.message)
    }
    const host: MainHost = {
      ...live,
      listChatRuntimes: async () => (refuseUse(), enforce('listChatRuntimes'), live.listChatRuntimes()),
      ensureSkillInstalled: async (root, skillId) => (
        refuseUse(),
        enforce('ensureSkillInstalled'),
        live.ensureSkillInstalled(root, skillId)
      ),
      getSkillStatus: async (root, skillId) => (
        refuseUse(),
        enforce('getSkillStatus'),
        live.getSkillStatus(root, skillId)
      ),
      getModuleDataDir: () => (refuseUse(), enforce('getModuleDataDir'), live.getModuleDataDir()),
      getAssetPath: (relativePath) => (refuseUse(), live.getAssetPath(relativePath)),
      getModuleAppState<T = unknown>(key: string): T | undefined {
        refuseUse()
        enforce('getModuleAppState')
        return live.getModuleAppState<T>(key)
      },
      async getWorkspaceGitInfo(workspaceId) {
        if (retired())
          return {
            ok: false,
            code: 'unavailable',
            message: copy.main.moduleHost.mainHost.switchedOffNoLongerReadsGit(moduleId),
          }
        const decision = gate(moduleId, 'getWorkspaceGitInfo', EXTENSION_MAIN_HOST_METHODS.getWorkspaceGitInfo)
        if (!decision.ok) return { ok: false, code: decision.code, message: decision.message }
        return live.getWorkspaceGitInfo(workspaceId)
      },
      // The factory is handed this host, as it always was: the guarded one.
      provideService<T>(token: ServiceToken<T>, factory: (host: MainHost) => T): T {
        refuseRetired()
        return live.provideService.call(host, token, factory) as T
      },
      getService<T>(token: ServiceToken<T>): T | undefined {
        refuseUse()
        return live.getService(token)
      },
      requireService<T>(token: ServiceToken<T>): T {
        refuseUse()
        return live.requireService(token)
      },
      registerMethods: (batch) => (refuseRetired(), enforce('registerMethods'), live.registerMethods(batch)),
      registerMcpTools: (tools) => (refuseRetired(), enforce('registerMcpTools'), live.registerMcpTools(tools)),
      registerHooks: (handlers) => (refuseRetired(), enforce('registerHooks'), live.registerHooks(handlers)),
      registerPanels: (panels) => (refuseRetired(), enforce('registerPanels'), live.registerPanels(panels)),
      events: live.events,
      watchModuleAppState: (cb) => (
        refuseRetired(),
        enforce('watchModuleAppState'),
        live.watchModuleAppState(boundToRegistrant(cb))
      ),
      onStartup: (hook) => (refuseRetired(), live.onStartup(hook)),
      onShutdownBegin: (hook) => (refuseRetired(), live.onShutdownBegin(hook)),
      onShutdown: (hook) => (refuseRetired(), live.onShutdown(hook)),
      registerSidecar: (spec, lifecycle) => (
        refuseRetired(),
        enforce('registerSidecar'),
        live.registerSidecar(spec, lifecycle)
      ),
      notify: (input) => {
        if (retired()) return
        enforce('notify')
        live.notify(input)
      },
      runCommand: async (action) => (refuseRetired(), enforce('runCommand'), live.runCommand(action)),
      openPanel: async (request) => (refuseRetired(), enforce('openPanel'), live.openPanel(request)),
      hiddenPage: (id) => {
        const page = live.hiddenPage(id)
        return Object.freeze({
          id: page.id,
          call: async <Result>(method: string, params?: unknown, callOptions?: HiddenPageCallOptions) => (
            refuseUse(),
            enforce('hiddenPage'),
            page.call<Result>(method, params, callOptions)
          ),
        })
      },
      setDoorNav: async (door, nav) => (refuseUse(), enforce('setDoorNav'), live.setDoorNav(door, nav)),
      emit: (topic, payload) => {
        if (retired()) return
        enforce('emit')
        live.emit(topic, payload)
      },
    }
    return host
  }

  function scopedHostFor(moduleId: string, load: ModuleLoad): MainHost {
    return {
      moduleId,
      supports: (capability) => {
        // A log row needs a client to reach: true only where delivery is wired.
        if (capability === 'notifications') return options.deliverModuleNotification !== undefined
        // A panel needs a window to open in: true only where one is wired.
        if (capability === 'open-panel') return options.openExtensionPanel !== undefined
        // A hidden page needs the desktop shell to run in: true only where one is wired.
        if (capability === 'hiddenPages') return options.hiddenPages?.available() ?? false
        return hostSupports(capability)
      },
      async listChatRuntimes() {
        const list = services.get(CHAT_RUNTIMES_SERVICE_KEY)?.value as
          (() => Promise<ModuleChatRuntimeOption[]>) | undefined
        return list ? list() : []
      },
      registerMethods(batch) {
        registerMethods(moduleId, batch as unknown as ModuleMethodRegistrations)
      },
      registerHooks() {
        throw new Error(copy.main.moduleHost.mainHost.moduleRegisteredHooksInBuildDogs(moduleId))
      },
      registerPanels() {
        throw new Error(copy.modules.mainHost.panelsInOwnProcess(moduleId))
      },
      events: {
        on() {
          throw new Error(copy.main.moduleHost.mainHost.moduleListenedForBuildDogsEvents(moduleId))
        },
      },
      registerMcpTools(tools) {
        const thirdParty = isThirdParty(moduleId)
        // An extension serves only the tools its extension.json declares, and
        // what agents are told of each is the manifest's, not the code's.
        const declared = thirdParty ? (options.resolveDeclaredMcpTools?.(moduleId) ?? []) : null
        if (declared) {
          for (const tool of tools) {
            if (!declared.some((entry) => entry.name === tool.name)) {
              throw new Error(copy.main.moduleHost.mainHost.mCPToolFromExtensionIs(tool.name, moduleId))
            }
          }
        }
        // Validate the whole batch before landing any of it: a module whose
        // registerMain fails on a collision must not leave half its tools
        // behind on the always-serving gateway.
        //
        // Names are compared as an MCP client files them (`a.b` and `a_b` are
        // one name to an agent), and against the gateway's own tools too: a
        // collision with a core tool used to be a warning in a log nobody
        // reads, while the module's tool quietly never reached an agent.
        const coreNames = [...(options.coreMcpToolNames?.() ?? [])]
        const batch = new Map<string, string>()
        for (const tool of tools) {
          const wire = mcpToolWireName(tool.name)
          const core = coreMcpToolConflict(tool.name, coreNames)
          if (core) {
            throw new Error(copy.main.moduleHost.mainHost.mCPToolFromModuleCollides(tool.name, moduleId, core))
          }
          const existing = allModuleTools().find((entry) => mcpToolWireName(entry.registration.name) === wire)
          if (existing) {
            throw new Error(
              copy.main.moduleHost.mainHost.mCPToolIsAlreadyRegisteredAs(
                tool.name,
                existing.moduleId,
                existing.registration.name,
              ),
            )
          }
          const twin = batch.get(wire)
          if (twin !== undefined) {
            throw new Error(copy.main.moduleHost.mainHost.mCPToolIsRegisteredTwice(tool.name, moduleId, twin))
          }
          batch.set(wire, tool.name)
        }
        for (const tool of tools) {
          const entry = declared?.find((candidate) => candidate.name === tool.name)
          const registration = entry
            ? { ...tool, description: entry.description, mutates: entry.access === 'operate' }
            : tool
          mcpTools.set(tool.name, { owner: moduleId, registration })
        }
      },
      ensureSkillInstalled(workspaceRoot, skillId) {
        return skillRegistry.ensureInstalled(workspaceRoot, skillId)
      },
      getSkillStatus(workspaceRoot, skillId) {
        return skillRegistry.getStatus(workspaceRoot, skillId)
      },
      getModuleDataDir() {
        const storage = services.get(MODULE_STORAGE_SERVICE_KEY)?.value as
          { dataDir?: (moduleId: string) => string } | undefined
        if (typeof storage?.dataDir !== 'function') {
          throw new Error(copy.main.moduleHost.mainHost.extensionAskedForItsData(moduleId))
        }
        return storage.dataDir(moduleId)
      },
      getAssetPath(relativePath) {
        return resolveAssetPath(moduleId, relativePath)
      },
      getModuleAppState<T = unknown>(key: string): T | undefined {
        if (typeof key !== 'string' || key.trim().length === 0) return undefined
        return appStateReader()?.get(moduleId)[key] as T | undefined
      },
      watchModuleAppState(cb) {
        const reader = appStateReader()
        if (!reader) return () => {}
        const stop = reader.subscribe(moduleId, cb)
        const owned = appStateWatches.get(moduleId) ?? new Set<() => void>()
        owned.add(stop)
        appStateWatches.set(moduleId, owned)
        return () => {
          if (!owned.delete(stop)) return
          stop()
        }
      },
      async getWorkspaceGitInfo(workspaceId) {
        const reader = services.get(WORKSPACE_GIT_INFO_SERVICE_KEY)?.value as
          { read?: (workspaceId: string) => Promise<ModuleWorkspaceGitInfoResult> } | undefined
        if (typeof reader?.read !== 'function') {
          return { ok: false, code: 'unavailable', message: copy.main.moduleHost.mainHost.workspaceGitInformationIsNot }
        }
        try {
          return await reader.read(workspaceId)
        } catch {
          return {
            ok: false,
            code: 'git_failed',
            message: copy.main.moduleHost.mainHost.theWorkspacesGitInformationCould,
          }
        }
      },
      provideService<T>(token: ServiceToken<T>, factory: (host: MainHost) => T): T {
        if (services.has(token.key)) {
          throw new Error(copy.main.moduleHost.mainHost.serviceIsAlreadyProvidedModule(token.key, moduleId))
        }
        const instance = factory(this)
        services.set(token.key, { moduleId, value: instance })
        return instance
      },
      getService<T>(token: ServiceToken<T>): T | undefined {
        assertServiceVisible(moduleId, token.key)
        const value = services.get(token.key)?.value as T | undefined
        return value === undefined ? undefined : asCaller(moduleId, token.key, value, load)
      },
      requireService<T>(token: ServiceToken<T>): T {
        assertServiceVisible(moduleId, token.key)
        if (!services.has(token.key)) {
          throw new Error(copy.main.moduleHost.mainHost.extensionRequiresServiceWhichNo(moduleId, token.key))
        }
        return asCaller(moduleId, token.key, services.get(token.key)!.value as T, load)
      },
      onStartup(hook) {
        startupHooks.push({ moduleId, hook })
      },
      onShutdownBegin(hook) {
        shutdownBeginHooks.push({ moduleId, hook })
      },
      onShutdown(hook) {
        shutdownHooks.push({ moduleId, hook })
      },
      registerSidecar(spec, lifecycle) {
        const existing = sidecarEntries.get(spec.id)
        if (existing) {
          throw new Error(copy.main.moduleHost.mainHost.sidecarIsAlreadyRegisteredBy(spec.id, existing.moduleId))
        }
        const entry: SidecarEntry = {
          spec,
          moduleId,
          lifecycle,
          state: lifecycle ? 'stopped' : 'declared',
        }
        sidecarEntries.set(spec.id, entry)
        if (entry.lifecycle) {
          // Compose with the hook pipeline: spawn keeps registration order
          // among this module's other startup hooks, and runShutdown's reverse
          // order stops sidecars last-started-first.
          if (spec.startOn !== 'demand') {
            startupHooks.push({ moduleId, hook: () => startSidecar(entry) })
          }
          shutdownHooks.push({ moduleId, hook: () => stopSidecar(entry) })
        }
        return sidecarHandleOf(entry)
      },
      notify(input) {
        emitNotification(moduleId, input)
      },
      emit(topic, payload) {
        emitModuleEvent(moduleId, topic, payload)
      },
      async runCommand(action) {
        if (!isStudioAction(action)) throw new Error(copy.main.moduleHost.mainHost.isNotOneOfBuildDogs(String(action)))
        // The window whose call this is: the person's, or a paired window, where
        // the action is; and which of its replacement calls asked, when one did.
        const { connectionId, replacementCall } = currentInvoker()
        if (
          !connectionId ||
          !extensionCommandRuns.run(connectionId, {
            moduleId,
            action,
            ...(replacementCall ? { call: replacementCall } : {}),
          })
        )
          throw Object.assign(new Error(copy.main.moduleHost.mainHost.extensionAskedToRunFor(moduleId, action)), {
            code: 'no_window',
          })
      },
      async openPanel(request) {
        // The module's own id is stamped on it: the request never names whose panel it opens.
        const shape = readPanelOpenShape(request)
        if (!shape.ok) throw invalidPanelOpen(moduleId, shape.message)
        const invoker = currentInvoker()
        // A client that is not the owner does not open the person's panels, nor hand them
        // data: nothing happens. The owner's own clients may, whatever kind of client each
        // is, and so may an agent on this machine, on any preset, since the extension's own
        // tool built the argument.
        if (!invoker.principal.owner) {
          // This also happens to an agent's call when the worker is serving a client that is
          // not the owner at the same time. The answer looks the same as a panel held behind, so the
          // log says why nothing opened.
          console.warn(
            `[modules] ${moduleId} openPanel opened nothing: ${narrowerThanThePerson(invoker) ?? invoker.label}, and a panel runs as the person.`,
          )
          return { revealed: false }
        }
        // An agent's tool call opens the panel in the agent's own workspace, and in no other.
        const bound = invoker.workspaceId
        if (bound && shape.request.workspaceId && shape.request.workspaceId !== bound)
          throw Object.assign(new Error(copy.modules.mainHost.openPanelOtherWorkspace(moduleId)), { code: 'forbidden' })
        // Spent before the argument is looked into, so a flood of large ones costs little.
        const spent = panelOpenBudgets.take(moduleId)
        if (!spent.ok)
          throw Object.assign(
            new Error(copy.modules.mainHost.openedPanelsTooOften(moduleId, Math.ceil(spent.retryAfterMs / 1000))),
            { code: 'rate_limited', retryAfterMs: spent.retryAfterMs },
          )
        const problem = shape.args === undefined ? null : panelOpenArgsProblem(shape.args)
        if (problem) throw invalidPanelOpen(moduleId, problem)
        // Only an agent's tool call, or a call from one of the person's windows,
        // may bring the panel to the front; the extension's own work opens it behind.
        const foreground = invoker.fromToolCall === true || invoker.connectionId !== undefined
        const order: ExtensionPanelOpenOrder = {
          moduleId,
          ...shape.request,
          ...(bound ? { workspaceId: bound } : {}),
          ...(shape.args !== undefined ? { args: shape.args as JsonValue } : {}),
          ...(foreground ? {} : { background: true as const }),
          ...(invoker.connectionId !== undefined && !invoker.fromToolCall ? { personAsked: true as const } : {}),
        }
        if (!options.openExtensionPanel) return { revealed: false }
        const answer = await options.openExtensionPanel(order)
        if (!answer.ok) throw Object.assign(new Error(answer.message), { code: answer.code })
        return { revealed: answer.revealed }
      },
      hiddenPage(id) {
        // The module's own id is stamped on each call: a module reaches only its own pages.
        const pageId = String(id)
        return Object.freeze({
          id: pageId,
          async call<Result>(method: string, params?: unknown, callOptions?: HiddenPageCallOptions): Promise<Result> {
            if (!options.hiddenPages) throw hiddenPageError('unavailable', copy.server.extensions.hiddenPages.notHere)
            return (await options.hiddenPages.call({
              extensionId: moduleId,
              pageId,
              method,
              params,
              ...(callOptions?.timeoutMs !== undefined ? { timeoutMs: callOptions.timeoutMs } : {}),
            })) as Result
          },
        })
      },
      async setDoorNav(door, nav) {
        // The module's own id is stamped on it: a module sets only its own doors' lists.
        const problem = typeof door === 'string' && door.length > 0 ? doorNavProblem(nav) : null
        if (typeof door !== 'string' || door.length === 0 || problem)
          throw Object.assign(
            new Error(
              copy.main.moduleHost.mainHost.doorNavRefused(
                moduleId,
                problem ?? copy.main.moduleHost.mainHost.doorNavNamesNoDoor,
              ),
            ),
            { code: 'invalid_params' },
          )
        const { selected: _selected, ...shared } = normalizeDoorNav(nav)
        const refused = options.publishDoorNav?.({ moduleId, doorId: door, nav: shared }) ?? null
        if (refused !== null)
          throw Object.assign(new Error(copy.main.moduleHost.mainHost.doorNavRefused(moduleId, refused)), {
            code: 'invalid_params',
          })
      },
    }
  }

  async function runHooks(
    hooks: ReadonlyArray<HookEntry<StartupHook | ShutdownBeginHook | ShutdownHook>>,
    failureLabel: string,
  ): Promise<void> {
    for (const { hook } of hooks) {
      try {
        await hook()
      } catch (err) {
        console.warn(`[modules] ${failureLabel} hook failed:`, err)
      }
    }
  }

  async function unregisterModule(moduleId: string): Promise<void> {
    // not-copy: the label goes only into the console warning that a failed hook logs.
    await runHooks(
      shutdownBeginHooks.filter((entry) => entry.moduleId === moduleId),
      `shutdown-begin for module "${moduleId}"`,
    )
    // not-copy: the label goes only into the console warning that a failed hook logs.
    await runHooks(
      [...shutdownHooks].reverse().filter((entry) => entry.moduleId === moduleId),
      `shutdown for module "${moduleId}"`,
    )

    startupHooks = startupHooks.filter((entry) => entry.moduleId !== moduleId)
    shutdownBeginHooks = shutdownBeginHooks.filter((entry) => entry.moduleId !== moduleId)
    shutdownHooks = shutdownHooks.filter((entry) => entry.moduleId !== moduleId)

    for (const [sidecarId, entry] of [...sidecarEntries]) {
      if (entry.moduleId === moduleId) sidecarEntries.delete(sidecarId)
    }
    methods.delete(moduleId)
    for (const [toolName, entry] of [...mcpTools]) {
      if (entry.owner === moduleId) mcpTools.delete(toolName)
    }
    for (const [serviceKey, entry] of [...services]) {
      if (entry.moduleId === moduleId) services.delete(serviceKey)
    }
    for (const stop of appStateWatches.get(moduleId) ?? []) stop()
    appStateWatches.delete(moduleId)
    // After its hooks, which may still say goodbye through it.
    loadGenerations.set(moduleId, (loadGenerations.get(moduleId) ?? 0) + 1)
  }

  // Every tool the gateway serves from a module: the ones registered here,
  // then those of the extensions whose code runs in a worker.
  function allModuleTools(): Array<{ moduleId: string; registration: McpToolRegistration }> {
    return [
      ...[...mcpTools.values()].map(({ owner, registration }) => ({ moduleId: owner, registration })),
      ...(workers?.mcpTools() ?? []),
    ]
  }

  function mcpToolNameProblem(moduleId: string, names: readonly string[]): string | null {
    const coreNames = [...(options.coreMcpToolNames?.() ?? [])]
    const others = allModuleTools().filter((tool) => tool.moduleId !== moduleId)
    const seen = new Map<string, string>()
    for (const name of names) {
      const wire = mcpToolWireName(name)
      const core = coreMcpToolConflict(name, coreNames)
      if (core) return copy.main.moduleHost.mainHost.mCPToolFromExtensionCollides(name, moduleId, core)
      const existing = others.find((tool) => mcpToolWireName(tool.registration.name) === wire)
      if (existing) return copy.main.moduleHost.mainHost.mCPToolIsAlreadyRegistered(name, existing.moduleId)
      const twin = seen.get(wire)
      if (twin !== undefined) return copy.main.moduleHost.mainHost.mCPToolIsDeclaredTwice(name, moduleId, twin)
      seen.set(wire, name)
    }
    return null
  }

  return {
    hostFor,
    declaredMethods: (moduleId) =>
      workers?.serves(moduleId)
        ? workers.declaredMethods(moduleId)
        : [...(methods.get(moduleId) ?? [])].map(([name, registration]) => ({ name, access: registration.access })),
    callModuleMethod,
    callFrameMethod: (request) => frameCalls(request),
    mcpToolRegistrations: () =>
      allModuleTools().map(({ moduleId, registration }) => ({
        moduleId,
        moduleDisplayName: options.resolveModuleManifest?.(moduleId)?.displayName ?? moduleId,
        registration,
      })),
    attachWorkers(port) {
      workers = port
    },
    gateHostMethod: (moduleId, method) =>
      gate(
        moduleId,
        method,
        Object.hasOwn(EXTENSION_MAIN_HOST_METHODS, method) ? EXTENSION_MAIN_HOST_METHODS[method] : undefined,
      ),
    // Null for one not loaded here (switched off, removed, never approved), whatever it was approved for.
    extensionGrant: (moduleId) => {
      if (options.isModulePresent && !options.isModulePresent(moduleId)) return null
      return options.resolveExtensionGrant
        ? options.resolveExtensionGrant(moduleId)
        : (options.resolveModuleManifest?.(moduleId)?.permissions ?? [])
    },
    mcpToolNameProblem,
    startupHooks: () => startupHooks.map((entry) => entry.hook),
    shutdownBeginHooks: () => shutdownBeginHooks.map((entry) => entry.hook),
    shutdownHooks: () => shutdownHooks.map((entry) => entry.hook),
    sidecars: () => [...sidecarEntries.values()].map((entry) => entry.spec),
    sidecarStatuses: () => [...sidecarEntries.values()].map(sidecarStatusOf),
    emitNotification,
    recentNotifications: () => recent,
    emitModuleEvent,
    async runStartup(): Promise<void> {
      started = true
      await runHooks(startupHooks, 'startup')
    },
    async runStartupForModule(moduleId: string): Promise<void> {
      // not-copy: the label goes only into the console warning that a failed hook logs.
      await runHooks(
        startupHooks.filter((entry) => entry.moduleId === moduleId),
        `startup for module "${moduleId}"`,
      )
    },
    async runShutdownBegin(): Promise<void> {
      await runHooks(shutdownBeginHooks, 'shutdown-begin')
    },
    async runShutdown(): Promise<void> {
      await runHooks([...shutdownHooks].reverse(), 'shutdown')
      started = false
    },
    unregisterModule,
    isStarted: () => started,
  }
}

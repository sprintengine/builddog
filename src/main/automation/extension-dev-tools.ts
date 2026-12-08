import { isAbsolute } from 'node:path'

import { isExtensionHookPoint } from '../../../packages/extension-sdk/src/hooks'
import {
  EXTENSION_EVENTS,
  isExtensionEventName,
  type ExtensionEventName,
} from '../../../packages/extension-sdk/src/events'
import {
  isRecord,
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
  type McpToolResult,
  isGuestDevice,
} from '../../shared/modules/mcp-tools'
import {
  currentInvoker,
  narrowerThanThePerson,
  runAsInvoker,
  type ExtensionInvoker,
} from '../module-host/extension-invocation'
import { isMostPermissiveCliPermissionPreset } from '../../shared/cli-permission-preset'
import type { ModuleMethodCallOutcome, ModuleMethodCallRequest } from '../module-host/main-host'
import type { ModuleLifecycle } from '../modules/module-lifecycle'
import { extensionDevEvents, type ExtensionDevEvents } from '../../server/extensions/dev/dev-events'
import type { SurfacePanelHub } from '../../server/extensions/surfaces/surface-hub'
import { copy } from '../../shared/copy'

// The extension dev loop, as tools on the Studio's gateway: what
// `builddog-extension dev …` calls over the local socket, and what an
// agent with Studio's tools calls itself.
//
//   extension.dev.load     register a development folder (or read it again)
//   extension.dev.unload   take one out
//   extension.dev.list     the development folders and how each stands
//   extension.dev.events   what happened since a number: logs, reloads, status, approval
//   extension.dev.request  call one of its worker's methods, as a frame does
//   extension.dev.hook     run one of its worker's hooks with a made-up event
//   extension.dev.emit     send its open frames a push, as its worker would
//   extension.dev.studioEvent  fire one of Studio's events at its worker and its surfaces alone
//
// Development folders are paths on this machine, so a paired device's call is
// refused. An agent may register a folder, but nothing here approves one: the
// person does, in Studio's window, where a registration that waits asks them
// (or in Settings > Extensions). `request`, `hook`, `emit` and `studioEvent` reach only a
// registered development folder's extension, never an installed one, and run
// as their caller (`bindDevToolsToCaller`): what a worker starts for a capped
// agent is no looser than that agent.

export const EXTENSION_DEV_TOOL_NAMES = [
  'extension.dev.load',
  'extension.dev.unload',
  'extension.dev.list',
  'extension.dev.events',
  'extension.dev.request',
  'extension.dev.hook',
  'extension.dev.emit',
  'extension.dev.studioEvent',
] as const

/** Change something: registering, removing, a worker's operate, a hook, a push. */
export const EXTENSION_DEV_MUTATION_TOOL_NAMES: readonly string[] = [
  'extension.dev.load',
  'extension.dev.unload',
  'extension.dev.request',
  'extension.dev.hook',
  'extension.dev.emit',
  'extension.dev.studioEvent',
]

/** What the tools reach of the Studio that serves them; null before its extensions load. */
export type ExtensionDevBackend = {
  lifecycle(): ModuleLifecycle | null
  callModuleMethod(request: ModuleMethodCallRequest): Promise<ModuleMethodCallOutcome>
  /** Start the worker if it is not running, then run its handler for `point`. */
  runHook(moduleId: string, point: string, event: unknown, invoker: ExtensionInvoker): Promise<unknown>
  /** Deliver a push to the extension's open frames, as `MainHost.emit` does. */
  emit(moduleId: string, topic: string, payload: unknown): void
  /**
   * One of Studio's events, to this extension alone: its worker (why it did
   * not hear it, or null) and its surfaces' subscriptions (how many did).
   */
  studioEvent?(
    moduleId: string,
    event: ExtensionEventName,
    payload: unknown,
    invoker: ExtensionInvoker,
  ): { worker: string | null; surfaces: number; surfacesWithheld?: string }
  /** The viewers of this server's surface panels, which `extension.dev.panel` views a panel through. */
  surfaces?(): Pick<SurfacePanelHub, 'open' | 'act'>
}

export type ExtensionDevToolsDeps = {
  backend: () => ExtensionDevBackend | null
  events?: ExtensionDevEvents
}

const HOOK_TIMEOUT_MS = 10_000

const WORKSPACE_KINDS = ['worktree', 'folder']
const AGENT_STATES = ['working', 'blocked', 'done']

/** What is wrong with a made-up workspace, or null: the shape the workspace events carry. */
function workspaceProblem(value: unknown, at: string): string | null {
  if (!isRecord(value)) return copy.main.automation.extensionDevTools.isAnObject(at)
  if (typeof value.workspaceId !== 'string') return copy.main.automation.extensionDevTools.workspaceIdIsAString(at)
  if (typeof value.name !== 'string') return copy.main.automation.extensionDevTools.nameIsAString(at)
  if (!WORKSPACE_KINDS.includes(value.kind as string))
    return copy.main.automation.extensionDevTools.kindIsWorktreeOrFolder(at)
  for (const key of ['folderPath', 'branch'])
    if (value[key] !== null && typeof value[key] !== 'string')
      return copy.main.automation.extensionDevTools.isAStringOrNull(at, key)
  return null
}

/**
 * What is wrong with a made-up payload for `event`, or null: the shape an
 * extension's handler is handed for it (`ExtensionEventPayloads`), so a test
 * cannot pass a payload Studio would never send.
 */
export function studioEventPayloadProblem(event: ExtensionEventName, payload: unknown): string | null {
  switch (event) {
    case 'workspace.created':
    case 'workspace.removed':
      return workspaceProblem(payload, copy.main.automation.extensionDevTools.thePayload)
    case 'workspace.changed': {
      if (!isRecord(payload)) return copy.main.automation.extensionDevTools.thePayloadIsWorkspace
      const workspace = payload.workspace
      const problem = workspaceProblem(workspace, copy.main.automation.extensionDevTools.thePayloadsWorkspace)
      if (problem) return problem
      const terminals = (workspace as Record<string, unknown>).terminals
      if (
        !Array.isArray(terminals) ||
        !terminals.every(
          (terminal) =>
            isRecord(terminal) &&
            typeof terminal.id === 'string' &&
            (terminal.title === null || typeof terminal.title === 'string'),
        )
      )
        return copy.main.automation.extensionDevTools.thePayloadsWorkspaceTerminalsIs
      return null
    }
    case 'agent.status.changed': {
      if (!isRecord(payload)) return copy.main.automation.extensionDevTools.thePayloadIsAnObject
      if (typeof payload.agentId !== 'string') return copy.main.automation.extensionDevTools.thePayloadsAgentIdIsA
      if (payload.where !== 'chat' && payload.where !== 'terminal')
        return copy.main.automation.extensionDevTools.thePayloadsWhereIsChat
      if (!AGENT_STATES.includes(payload.state as string))
        return copy.main.automation.extensionDevTools.thePayloadsStateIsWorking
      if (typeof payload.failed !== 'boolean') return copy.main.automation.extensionDevTools.thePayloadsFailedIsTrue
      for (const key of ['workspaceId', 'terminalId', 'title'])
        if (payload[key] !== null && typeof payload[key] !== 'string')
          return copy.main.automation.extensionDevTools.thePayloadsIsAString(key)
      if (typeof payload.receivedAt !== 'number') return copy.main.automation.extensionDevTools.thePayloadsReceivedAtIsA
      return null
    }
  }
}

/** A refusal with what the caller may act on: the issues, the folders, the worker's own code. */
function devError(code: string, message: string, data?: Record<string, unknown>): McpToolResult {
  const error = toolError(code, message)
  if (!data) return error
  return { ...error, structuredContent: { ok: false, error: { code, message, data } } }
}

function refusedRemote(context: McpConnectionContext | undefined): McpToolResult | null {
  return isGuestDevice(context)
    ? toolError('not_permitted', copy.main.automation.extensionDevTools.developmentFoldersArePathsOn)
    : null
}

/**
 * The tools that run extension code for their caller: run as that caller. A
 * Studio event's worker handlers run as the caller too (the invoker rides the
 * event's queue); its surfaces, which answer as the person, are not told for a
 * caller narrower than the person (extension-events.ts `emitTo`).
 */
const RUN_AS_CALLER = new Set([
  'extension.dev.request',
  'extension.dev.hook',
  'extension.dev.studioEvent',
  'extension.dev.panel',
])
/**
 * Answered by the desktop shell over its own connection, which holds no
 * caller: refused to a capped one. A shot runs the surface's calls as the
 * person; an opened panel or editor lives on in the person's window, its
 * calls answered as them for as long as it is open.
 */
const REFUSED_TO_CAPPED: ReadonlyMap<string, (ceiling: string) => string> = new Map([
  [
    'visual.extension_shot',
    (ceiling: string) => copy.main.automation.extensionDevTools.aPictureRunsTheSurfaces(ceiling),
  ],
  ['extension.open', (ceiling: string) => copy.main.automation.extensionDevTools.anOpenedPanelOrEditor(ceiling)],
])

/**
 * `extension.open` of a panel is not refused to a capped agent. Opening a
 * panel only shows the extension's own surface, as when the person opens it.
 * What a caller narrower than the person must not do is feed that surface
 * data of its choosing, which then runs as the person: so its `args` are
 * refused, and the panel can still be opened without them. A file in a custom
 * editor stays refused to a capped agent (`REFUSED_TO_CAPPED`).
 */
function heldOpen(
  tool: McpToolRegistration,
  callerInvoker: (context: McpConnectionContext | undefined) => ExtensionInvoker,
): McpToolRegistration {
  const refusal = REFUSED_TO_CAPPED.get(tool.name)!
  return {
    ...tool,
    handler: (args, context) => {
      const invoker = callerInvoker(context)
      const ceiling = invoker.permissionCeiling
      if (args.editor !== undefined && ceiling !== null && !isMostPermissiveCliPermissionPreset(ceiling))
        return Promise.resolve(toolError('not_permitted', refusal(ceiling)))
      const narrower = args.args === undefined ? null : narrowerThanThePerson(invoker)
      if (narrower)
        return Promise.resolve(
          toolError(
            'not_permitted',
            `${narrower.charAt(0).toUpperCase()}${narrower.slice(1)}. A panel runs as the person, so this caller cannot hand it an argument: open it without "args".`,
          ),
        )
      return tool.handler(args, context)
    },
  }
}

/**
 * The gateway's tools with the dev loop's held to who calls them: a request
 * or a hook runs as its caller (an agent here is the person under its own
 * launch ceiling), so a chat the worker starts for a `manual` agent runs on
 * `manual`. A shot's surface calls, and an opened panel's or editor's, are
 * answered over the shell's own connection, which cannot carry a ceiling, so
 * a capped agent is refused a shot and an editor. It may open a panel, but
 * not hand it an argument (`heldOpen`).
 */
export function bindDevToolsToCaller(
  tools: McpToolRegistration[],
  callerInvoker: (context: McpConnectionContext | undefined) => ExtensionInvoker,
): McpToolRegistration[] {
  return tools.map((tool) => {
    if (RUN_AS_CALLER.has(tool.name))
      return {
        ...tool,
        handler: (args, context) => runAsInvoker(callerInvoker(context), () => tool.handler(args, context)),
      }
    if (tool.name === 'extension.open') return heldOpen(tool, callerInvoker)
    const refusal = REFUSED_TO_CAPPED.get(tool.name)
    if (refusal)
      return {
        ...tool,
        handler: (args, context) => {
          const ceiling = callerInvoker(context).permissionCeiling
          if (ceiling !== null && !isMostPermissiveCliPermissionPreset(ceiling))
            return Promise.resolve(toolError('not_permitted', refusal(ceiling)))
          return tool.handler(args, context)
        },
      }
    return tool
  })
}

function stringArg(args: Record<string, unknown>, key: string, max = 4096): string | null {
  const value = args[key]
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value : null
}

function lifecycleOf(deps: ExtensionDevToolsDeps): ModuleLifecycle | McpToolResult {
  const lifecycle = deps.backend()?.lifecycle()
  return lifecycle ?? toolError('unavailable', copy.main.automation.extensionDevTools.thisBuildDogsExtensionsHaveNot)
}

const isResult = (value: unknown): value is McpToolResult =>
  isRecord(value) && Array.isArray((value as { content?: unknown }).content)

/** Whether `path` is `folder` or inside it, with either separator. */
export function isInFolder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`)
}

/**
 * The development folder's extension a call names: `moduleId`, or the
 * development folder at `path`. An installed extension is refused: the dev
 * loop drives the author's own working copy, nothing the person installed.
 */
async function moduleIdOf(lifecycle: ModuleLifecycle, args: Record<string, unknown>): Promise<string | McpToolResult> {
  const moduleId = stringArg(args, 'moduleId', 200)
  const path = moduleId ? null : stringArg(args, 'path')
  if (!moduleId && !path)
    return toolError('invalid_arguments', copy.main.automation.extensionDevTools.nameTheExtensionModuleIdOr)
  const folders = await lifecycle.devFolders()
  const waiting = (folder: { waiting?: boolean; moduleId?: string }) =>
    toolError('approval_required', copy.main.automation.extensionDevTools.waitsForThePersonTo(folder.moduleId))
  if (moduleId) {
    const named = folders.find((folder) => folder.moduleId === moduleId)
    if (named?.waiting) return waiting(named)
    if (named) return moduleId
    return toolError('not_found', copy.main.automation.extensionDevTools.isNotADevelopmentFolders(moduleId))
  }
  const found = folders.find((folder) => isInFolder(path!, folder.path))
  if (!found) return toolError('not_found', copy.main.automation.extensionDevTools.isNotADevelopmentFolder(path))
  if (!found.moduleId)
    return toolError(
      'extension_invalid',
      found.error ?? copy.main.automation.extensionDevTools.holdsNoExtensionBuildDogLoads(path),
    )
  if (found.waiting) return waiting(found)
  return found.moduleId
}

/** The same, for the dev loop's tools that live beside the surfaces they reach (`extension.dev.panel`). */
export const devModuleIdOf = moduleIdOf

export function createExtensionDevTools(deps: ExtensionDevToolsDeps): McpToolRegistration[] {
  const events = deps.events ?? extensionDevEvents
  const pathSchema = {
    type: 'string',
    description: 'The development folder: an absolute path on the machine BuildDog runs on.',
  }
  const target = {
    moduleId: { type: 'string', description: 'The extension’s install key, `local.<id>`.' },
    path: pathSchema,
  }
  return [
    {
      name: 'extension.dev.load',
      description:
        'Register a folder holding an extension.json as a development folder: BuildDog loads it from where it is, ' +
        'with no build and no install copy, and reads it again on every save (its worker restarts, its panels ' +
        'redraw). Registering one already registered reads it again now. Nothing in it runs until the person ' +
        "approves it in BuildDog's window, which asks them as soon as it is registered (also Settings > Extensions): " +
        "the answer's `approval.state` is `pending` until then. Poll `extension.dev.list`, or follow " +
        '`extension.dev.events`, to see it approved. A save asks again only when it asks for more. One whose key an ' +
        'installed extension has stands in for it only once the person approves that; the installed one runs until then.',
      inputSchema: {
        type: 'object',
        properties: { path: pathSchema },
        required: ['path'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const path = stringArg(args, 'path')
        if (!path || !isAbsolute(path))
          return toolError('invalid_arguments', copy.main.automation.extensionDevTools.pathIsTheFolderAs)
        if (args.approve !== undefined)
          return toolError(
            'invalid_arguments',
            copy.main.automation.extensionDevTools.nothingOverThisConnectionApproves,
          )
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        const answer = await lifecycle.devLoad(path)
        if (!answer.ok)
          return devError(answer.code, answer.message, answer.issues ? { issues: answer.issues } : undefined)
        return toolSuccess({ ...answer, latestEvent: events.latest() })
      },
    },
    {
      name: 'extension.dev.unload',
      description: 'Take a development folder out of BuildDog (its files stay); its approval goes with it.',
      inputSchema: { type: 'object', properties: target, additionalProperties: false },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        const moduleId = stringArg(args, 'moduleId', 200)
        const path = stringArg(args, 'path')
        if (!moduleId && !path)
          return toolError('invalid_arguments', copy.main.automation.extensionDevTools.nameTheFolderPathOr)
        const answer = await lifecycle.devUnload(moduleId ? { moduleId } : { path: path! })
        if (!answer.ok)
          return devError(answer.code, answer.message, answer.loaded ? { loaded: answer.loaded } : undefined)
        return toolSuccess(answer)
      },
    },
    {
      name: 'extension.dev.list',
      description:
        'The development folders registered here, in the order they load (after every installed extension), ' +
        'each with its extension, its approval and how it runs now.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      mutates: false,
      handler: async (_args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        const [folders, installed] = await Promise.all([lifecycle.devFolders(), lifecycle.installed()])
        return toolSuccess({
          folders: folders.map((folder) => {
            const view = installed.modules.find((module) => module.manifest.id === folder.moduleId)
            return view ? { ...folder, launch: view.launch } : folder
          }),
          latestEvent: events.latest(),
        })
      },
    },
    {
      name: 'extension.dev.events',
      description:
        'What happened to extensions after event number `after` (0: everything kept): `log` lines from the worker ' +
        'and frames (errors at file:line:col), `reloaded` after a save, `status` changes, and `approval` when a ' +
        'save asks for more. Call again with the last `seq` you saw.',
      inputSchema: {
        type: 'object',
        properties: {
          after: { type: 'integer', minimum: 0 },
          moduleId: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 500 },
        },
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const after = typeof args.after === 'number' && args.after >= 0 ? Math.floor(args.after) : 0
        const limit = typeof args.limit === 'number' ? Math.min(500, Math.max(1, Math.floor(args.limit))) : 200
        const moduleId = stringArg(args, 'moduleId', 200) ?? undefined
        const found = events.since(after, moduleId, limit)
        return toolSuccess({ events: found, latest: events.latest() })
      },
    },
    {
      name: 'extension.dev.request',
      description:
        'Call one of an extension worker’s methods (`studio.registerMethods`) the way a desktop-only frame’s ' +
        '`studio.methods().read/operate` does, starting the worker if it is not running, and answer what it answered.',
      inputSchema: {
        type: 'object',
        properties: {
          ...target,
          method: { type: 'string' },
          access: { type: 'string', enum: ['read', 'operate'] },
          params: {},
        },
        required: ['method'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const backend = deps.backend()
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle) || !backend)
          return isResult(lifecycle)
            ? lifecycle
            : toolError('unavailable', copy.main.automation.extensionDevTools.notLoadedYet)
        const moduleId = await moduleIdOf(lifecycle, args)
        if (typeof moduleId !== 'string') return moduleId
        const method = stringArg(args, 'method', 100)
        if (!method) return toolError('invalid_arguments', copy.main.automation.extensionDevTools.methodIsTheNameThe)
        const access = args.access === 'read' ? 'read' : 'operate'
        const outcome = await backend.callModuleMethod({
          moduleId,
          method,
          access,
          params: args.params,
          clientId: 'extension-dev',
          ...(access === 'operate' ? { commandId: `extension-dev:${Date.now().toString(36)}` } : {}),
          invoker: currentInvoker(),
        })
        if (!outcome.ok) return devError('extension_request_failed', outcome.message, { requestCode: outcome.code })
        return toolSuccess({ moduleId, method, result: outcome.answer })
      },
    },
    {
      name: 'extension.dev.hook',
      description:
        'Run one of an extension worker’s hooks (`contributes.hooks`) with an event you make up, as BuildDog runs it ' +
        'before an action, and answer what the hook decided. Nothing else in BuildDog happens.',
      inputSchema: {
        type: 'object',
        properties: { ...target, point: { type: 'string' }, event: {} },
        required: ['point', 'event'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const backend = deps.backend()
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle) || !backend)
          return isResult(lifecycle)
            ? lifecycle
            : toolError('unavailable', copy.main.automation.extensionDevTools.notLoadedYet)
        const moduleId = await moduleIdOf(lifecycle, args)
        if (typeof moduleId !== 'string') return moduleId
        const point = stringArg(args, 'point', 100)
        if (!point || !isExtensionHookPoint(point))
          return toolError(
            'invalid_arguments',
            copy.main.automation.extensionDevTools.isNotAHookPoint(String(args.point)),
          )
        try {
          const answer = await Promise.race([
            backend.runHook(moduleId, point, args.event, currentInvoker()),
            new Promise((_, reject) =>
              setTimeout(
                () =>
                  reject(new Error(copy.main.automation.extensionDevTools.theHookDidNotAnswer(HOOK_TIMEOUT_MS / 1000))),
                HOOK_TIMEOUT_MS,
              ).unref?.(),
            ),
          ])
          return toolSuccess({ moduleId, point, answer: answer ?? null })
        } catch (error) {
          return toolError('extension_hook_failed', error instanceof Error ? error.message : String(error))
        }
      },
    },
    {
      name: 'extension.dev.emit',
      description:
        'Send an extension’s open frames a push (`studio.on("push")`), as its worker’s `studio.emit` would: to ' +
        'test how a desktop-only frame (a panel with "ui": "html", a door, a settings section) reacts without ' +
        'making the worker send it. A surface panel has no frame and hears nothing here; drive it with ' +
        '`extension.dev.panel`, or in a test with the testing kit’s `openSurface`.',
      inputSchema: {
        type: 'object',
        properties: { ...target, topic: { type: 'string' }, payload: {} },
        required: ['topic'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const backend = deps.backend()
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle) || !backend)
          return isResult(lifecycle)
            ? lifecycle
            : toolError('unavailable', copy.main.automation.extensionDevTools.notLoadedYet)
        const moduleId = await moduleIdOf(lifecycle, args)
        if (typeof moduleId !== 'string') return moduleId
        const topic = stringArg(args, 'topic', 200)
        if (!topic) return toolError('invalid_arguments', copy.main.automation.extensionDevTools.topicIsThePushsName)
        backend.emit(moduleId, topic, args.payload)
        return toolSuccess({ moduleId, topic, delivered: true })
      },
    },
    {
      name: 'extension.dev.studioEvent',
      description:
        'Fire one of BuildDog’s events (`workspace.created`, `workspace.removed`, `workspace.changed`, ' +
        '`agent.status.changed`) at a development folder’s extension alone: its worker’s `studio.events.on` ' +
        'handlers and its open surfaces’ `studio.on`, as BuildDog would send it, to test a handler without making ' +
        'the change. The payload is checked against the event’s shape. Its worker hears it only if extension.json ' +
        'lists the event and its approval holds the event’s permission. Its handlers run as you, under your own ' +
        'permission preset; below bypass, its surfaces (which answer as the person) are not told.',
      inputSchema: {
        type: 'object',
        properties: { ...target, event: { type: 'string', enum: [...EXTENSION_EVENTS] }, payload: {} },
        required: ['event', 'payload'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const backend = deps.backend()
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle) || !backend?.studioEvent)
          return isResult(lifecycle)
            ? lifecycle
            : toolError('unavailable', copy.main.automation.extensionDevTools.notLoadedYet)
        const moduleId = await moduleIdOf(lifecycle, args)
        if (typeof moduleId !== 'string') return moduleId
        if (!isExtensionEventName(args.event))
          return toolError(
            'invalid_arguments',
            copy.main.automation.extensionDevTools.eventIsOneOfBuildDogs(EXTENSION_EVENTS.join(', ')),
          )
        const problem = studioEventPayloadProblem(args.event, args.payload)
        if (problem) return toolError('invalid_arguments', problem)
        // Who fired it (bindDevToolsToCaller): its worker's handlers run as them.
        const heard = backend.studioEvent(moduleId, args.event, args.payload, currentInvoker())
        return toolSuccess({
          moduleId,
          event: args.event,
          worker: heard.worker === null ? 'queued' : `not delivered: ${heard.worker}`,
          surfaces: heard.surfaces,
          ...(heard.surfacesWithheld ? { surfacesWithheld: heard.surfacesWithheld } : {}),
        })
      },
    },
  ]
}

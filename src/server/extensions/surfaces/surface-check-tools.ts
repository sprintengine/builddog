import { randomUUID } from 'node:crypto'

import type { ComponentNode } from '../../../../packages/extension-sdk/src/components/tree'
import {
  createPanelWindow,
  type PanelControls,
  type PanelQuery,
  type PanelTreeNode,
} from '../../../../packages/extension-sdk/src/testing-window'
import { panelOpenArgsProblem } from '../../../../packages/extension-sdk/src/panels'
import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'
import { STUDIO_SURFACE_LIMITS, type StudioSurfacePush } from '../../../../packages/studio-protocol/src/surfaces'
import {
  isGuestDevice,
  isRecord,
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
  type McpToolResult,
} from '../../../shared/modules/mcp-tools'
import { currentInvoker, type ExtensionInvoker } from '../../../main/module-host/extension-invocation'
import { openableExtension } from '../../../main/modules/extension-panel-open'
import { devModuleIdOf, type ExtensionDevBackend } from '../../../main/automation/extension-dev-tools'
import { tailnetStudioClientId } from '../../../main/automation/tailnet/tailnet-studio-endpoint'
import type { WorkerSurfaceInvoker } from '../workers/worker-protocol'
import type { SurfaceInvokers } from './surface-hub'

// `extension.dev.panel`: one of a development folder's surface panels
// (`"ui": "surface"`), opened as a headless viewer on the server that runs
// its worker, for the agent that is writing it. The viewer is drawn the way
// every client draws a surface panel: the server's surface hub carries the
// worker's envelopes, BuildDog's surface reader applies them, and the SDK's
// headless window draws the reader's tree and gives the agent the person's
// hands on it (press, type, choose and the rest). So it needs no window and no
// desktop: a server on another machine checks its own panels, and an agent
// there sees what a person would see.
//
// The viewer lives for one call. It subscribes, waits for the first snapshot,
// runs the steps one at a time (each waits until the panel has answered it),
// and answers an outline of what is drawn, with the panel's refusals and
// anything the reader or the catalogue's checker warned of. The actions run as
// the caller (`bindDevToolsToCaller`), so what the panel starts for a capped
// agent is no looser than that agent.

export const EXTENSION_DEV_PANEL_TOOL = 'extension.dev.panel'

/** How long the first snapshot may take: a worker that is not running starts first. */
const FIRST_DRAW_MS = 30_000
/** How long one step may wait for the panel to answer it, counted again each time the panel answers one of its actions. */
const STEP_ANSWER_MS = 10_000
/** How long one step may take in all, however steadily the panel answers it. */
const STEP_MAX_MS = 60_000
/**
 * The viewer's actions that may wait for the panel at once. Typing sends one
 * action for each character, and the hub starts a viewer again from a snapshot
 * past `waitingActions`, which would lose what was typed. So the viewer holds
 * each new action while this many are unanswered, half the hub's bound.
 */
const MAX_UNANSWERED = STUDIO_SURFACE_LIMITS.waitingActions / 2
/** How long the viewer waits after an answer for what the panel sends next. */
const QUIET_MS = 150
const MAX_STEPS = 20
// What the tool answers is bounded, whatever the panel draws or says: a panel is the author's code.
const MAX_OUTLINE_LINES = 400
const MAX_OUTLINE_CHARS = 32_000
/** A text or a prop in the outline is cut to this many characters. */
const MAX_QUOTED = 200
/** The refusals, errors, warnings and openings listed, each; the answer counts the rest. */
const MAX_LISTED = 20
/** One refusal, error, warning or opening is cut to this many characters. */
const MAX_ENTRY = 500
const STEP_ACTIONS = ['press', 'type', 'toggle', 'select', 'choose', 'move', 'submit', 'dismiss', 'confirm'] as const
type StepAction = (typeof STEP_ACTIONS)[number]

/**
 * `load`, run once and its answer kept. A load that failed is not kept: the
 * next call tries again, rather than every later call failing as the first did.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null
  return () =>
    (loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    }))
}

/** What the tool reaches of the reader: loaded on the first call, so a server that never checks a panel never loads it. */
type ReaderModule = typeof import('../../../../packages/surface-reader/src/index')
const loadReader = loadOnce((): Promise<ReaderModule> => import('../../../../packages/surface-reader/src/index'))

/**
 * A guest device names a development folder by its extension's key, never by
 * its path: the paths are this machine's, as the sibling dev tools hold them.
 * The owner's own device (`machine:operate`) is held to what the owner is, so
 * it may name a path, as it may with the other dev tools (`isGuestDevice`).
 * What any caller may do in the panel comes from its grant alone, as when it
 * views the same panel over `surfaces.panel`.
 */
export function refusedFolderPath(
  args: Record<string, unknown>,
  context: McpConnectionContext | undefined,
): McpToolResult | null {
  return isGuestDevice(context) && args.path !== undefined
    ? toolError(
        'not_permitted',
        'Development folders are paths on the machine BuildDog runs on; a paired device names one by its "moduleId".',
      )
    : null
}

/**
 * The panel's view of the caller, as `surfaceInvokerOfGrant` builds it for a
 * Studio connection: `owner` for the person's own agents, and a paired device
 * by its own client id and name, with what its grant holds now (the caller's
 * principal is read from that grant). Null for a caller whose client BuildDog
 * cannot name, which is refused rather than given an id that others share.
 */
export function surfaceInvokerOfCaller(
  invoker: ExtensionInvoker,
  context: McpConnectionContext | undefined,
): WorkerSurfaceInvoker | null {
  const grants = [...invoker.principal.permissions]
  if (invoker.principal.owner) return { clientId: 'owner', grants }
  const deviceId = context?.metadata.kind === 'remote-tailnet' ? context.metadata.deviceId : undefined
  if (!deviceId) return null
  return { clientId: tailnetStudioClientId(deviceId), deviceName: context?.metadata.deviceName ?? deviceId, grants }
}

/** A target the way the headless window finds one: by type, role, text, label or key. */
function targetOf(value: unknown): PanelQuery | null {
  if (!isRecord(value)) return null
  const query: PanelQuery = {}
  for (const key of ['type', 'role', 'text', 'label', 'testId'] as const) {
    const field = value[key]
    if (field === undefined) continue
    if (typeof field !== 'string' || field.length > 500) return null
    query[key] = field
  }
  return Object.keys(query).length > 0 ? query : null
}

type Step = {
  action: StepAction
  target: PanelQuery
  text?: string
  value?: string
  toLaneId?: string
  index?: number
}

function stepsOf(value: unknown): Step[] | string {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_STEPS) return `"steps" is a list of at most ${MAX_STEPS} steps.`
  const steps: Step[] = []
  for (const [at, raw] of value.entries()) {
    const where = `steps[${at}]`
    if (!isRecord(raw)) return `${where} is an object.`
    if (!STEP_ACTIONS.includes(raw.action as StepAction)) return `${where}.action is one of ${STEP_ACTIONS.join(', ')}.`
    const target = targetOf(raw.target)
    if (!target) return `${where}.target names a component by type, role, text, label or testId.`
    const step: Step = { action: raw.action as StepAction, target }
    if (raw.text !== undefined) {
      if (typeof raw.text !== 'string' || raw.text.length > 2000) return `${where}.text is at most 2,000 characters.`
      step.text = raw.text
    }
    if (raw.value !== undefined) {
      if (typeof raw.value !== 'string' || raw.value.length > 500) return `${where}.value is a string.`
      step.value = raw.value
    }
    if (raw.toLaneId !== undefined) {
      if (typeof raw.toLaneId !== 'string') return `${where}.toLaneId is a lane's id.`
      step.toLaneId = raw.toLaneId
    }
    if (raw.index !== undefined) {
      if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0)
        return `${where}.index is a place in the lane, counting from 0.`
      step.index = raw.index
    }
    if (step.action === 'type' && step.text === undefined) return `${where}: "type" needs "text".`
    if ((step.action === 'select' || step.action === 'choose') && step.value === undefined)
      return `${where}: "${step.action}" needs "value".`
    if (step.action === 'move' && step.index === undefined) return `${where}: "move" needs "index".`
    steps.push(step)
  }
  return steps
}

function runStep(controls: PanelControls, step: Step): Promise<void> {
  switch (step.action) {
    case 'press':
      return controls.press(step.target)
    case 'type':
      return controls.type(step.target, step.text ?? '', { replace: true })
    case 'toggle':
      return controls.toggle(step.target)
    case 'select':
      return controls.select(step.target, step.value ?? '')
    case 'choose':
      return controls.choose(step.target, step.value ?? '')
    case 'move':
      return controls.move(step.target, {
        index: step.index ?? 0,
        ...(step.toLaneId !== undefined ? { toLaneId: step.toLaneId } : {}),
      })
    case 'submit':
      return controls.submit(step.target)
    case 'dismiss':
      return controls.dismiss(step.target)
    case 'confirm':
      return controls.confirm(step.target)
  }
}

const OUTLINE_PROPS = ['label', 'title', 'text', 'value', 'placeholder', 'description', 'laneId', 'cardId'] as const

/** `text` cut to `max` characters, with an ellipsis when it was longer, and never in the middle of a character. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text
  // A character past U+FFFF is two code units; the first of them alone is no character.
  const high = text.charCodeAt(max - 1)
  const end = high >= 0xd800 && high <= 0xdbff ? max - 1 : max
  return `${text.slice(0, end)}…`
}

/** A value as the outline quotes it: a string cut to `MAX_QUOTED` characters. */
const quoted = (value: string | number | boolean): string =>
  JSON.stringify(typeof value === 'string' ? cut(value, MAX_QUOTED) : value)

/**
 * The drawn tree as indented lines: each component's type, its key, its text
 * and the props that say what it is. Each quoted value is cut to
 * `MAX_QUOTED` characters, and the whole is cut at `MAX_OUTLINE_LINES` lines
 * or `MAX_OUTLINE_CHARS` characters, with a last line that says so.
 */
export function outlinePanel(tree: PanelTreeNode | null): string[] {
  if (!tree) return []
  const lines: string[] = []
  let chars = 0
  let full = false
  const walk = (node: PanelTreeNode, depth: number): void => {
    if (full) return
    const text = node.children
      .filter((child): child is string => typeof child === 'string')
      .join(' ')
      .trim()
    const said = OUTLINE_PROPS.flatMap((key) => {
      const value = node.props[key]
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? [`${key}: ${quoted(value)}`]
        : []
    })
    const line = `${'  '.repeat(depth)}${node.type}${node.key ? ` #${cut(node.key, MAX_QUOTED)}` : ''}${text ? ` ${quoted(text)}` : ''}${said.length > 0 ? ` (${said.join(', ')})` : ''}`
    if (lines.length >= MAX_OUTLINE_LINES || chars + line.length > MAX_OUTLINE_CHARS) {
      full = true
      return
    }
    lines.push(line)
    chars += line.length
    for (const child of node.children) if (typeof child !== 'string') walk(child, depth + 1)
  }
  walk(tree, 0)
  if (full)
    lines.push(
      `… the outline stops at ${MAX_OUTLINE_LINES} components or ${MAX_OUTLINE_CHARS.toLocaleString('en')} characters; the rest is left out.`,
    )
  return lines
}

/**
 * Each list as the answer carries it: at most `MAX_LISTED` entries, each cut
 * to `MAX_ENTRY` characters, and how many entries of each list were left out.
 */
export function boundedLists<K extends string>(
  lists: Record<K, readonly string[]>,
): { lists: Record<K, string[]>; leftOut: Partial<Record<K, number>> } {
  const bounded = {} as Record<K, string[]>
  const leftOut: Partial<Record<K, number>> = {}
  for (const key of Object.keys(lists) as K[]) {
    const list = lists[key]
    bounded[key] = list.slice(0, MAX_LISTED).map((entry) => cut(entry, MAX_ENTRY))
    if (list.length > MAX_LISTED) leftOut[key] = list.length - MAX_LISTED
  }
  return { lists: bounded, leftOut }
}

export type ExtensionDevPanelToolDeps = {
  backend: () => ExtensionDevBackend | null
  /** How long the viewer waits, shortened in tests: for the first snapshot, and for the panel to answer a step. */
  waits?: { firstDrawMs?: number; stepAnswerMs?: number }
}

export function createExtensionDevPanelTool(deps: ExtensionDevPanelToolDeps): McpToolRegistration {
  return {
    name: EXTENSION_DEV_PANEL_TOOL,
    description:
      'Open one of a development folder’s surface panels (`"ui": "surface"`) as a headless viewer on the machine ' +
      'that runs its worker, drawn as every BuildDog client draws it (BuildDog’s surface reader, no window needed), ' +
      'optionally act on it as the person would, and answer what it drew: an outline of the components, with each ' +
      'one’s text, label and key, the sentences of actions the panel refused, and what the reader warned of. ' +
      '`steps` run in order, each once the panel answered the one before: press, type (replaces the text), toggle, ' +
      'select and choose (`value`), move (a BoardCard to `toLaneId` at `index`), submit, dismiss and confirm, each ' +
      'on a `target` found by type, role, text, label or testId. The panel keeps one model for each workspace, as ' +
      'it does for a person: your own workspace’s unless you name `workspaceId` (only on a connection bound to ' +
      'none), and null for none. The actions run as you, under your own permission preset.',
    inputSchema: {
      type: 'object',
      properties: {
        moduleId: { type: 'string', description: 'The extension’s install key, `local.<id>`.' },
        path: {
          type: 'string',
          description: 'The development folder: an absolute path on the machine BuildDog runs on.',
        },
        panel: {
          type: 'string',
          description: 'The panel’s id in extension.json; its first surface panel when left out.',
        },
        workspaceId: { type: ['string', 'null'], description: 'The workspace the panel is viewed in; null for none.' },
        args: { description: 'What `openPanel` would hand it, as JSON of at most 8 KiB.' },
        steps: {
          type: 'array',
          maxItems: MAX_STEPS,
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: [...STEP_ACTIONS] },
              target: {
                type: 'object',
                properties: {
                  type: { type: 'string' },
                  role: { type: 'string' },
                  text: { type: 'string' },
                  label: { type: 'string' },
                  testId: { type: 'string' },
                },
                additionalProperties: false,
              },
              text: { type: 'string' },
              value: { type: 'string' },
              toLaneId: { type: 'string' },
              index: { type: 'integer', minimum: 0 },
            },
            required: ['action', 'target'],
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    mutates: true,
    handler: async (args, context) => {
      const byPath = refusedFolderPath(args, context)
      if (byPath) return byPath
      const backend = deps.backend()
      const lifecycle = backend?.lifecycle()
      const hub = backend?.surfaces?.()
      if (!backend || !lifecycle || !hub)
        return toolError('unavailable', 'This BuildDog’s extensions have not loaded yet; try again in a moment.')
      const moduleId = await devModuleIdOf(lifecycle, args)
      if (typeof moduleId !== 'string') return moduleId
      const steps = stepsOf(args.steps)
      if (typeof steps === 'string') return toolError('invalid_arguments', steps)
      if (args.args !== undefined) {
        const problem = panelOpenArgsProblem(args.args)
        if (problem) return toolError('invalid_arguments', `${problem}.`)
      }
      const bound = context?.metadata.workspaceId ?? null
      const named = args.workspaceId
      if (named !== undefined && named !== null && typeof named !== 'string')
        return toolError('invalid_arguments', '"workspaceId" is a workspace’s id, or null for none.')
      if (bound && named !== undefined && named !== bound)
        return toolError('forbidden', 'This connection is bound to its own workspace; drop `workspaceId`.')
      const workspaceId = bound ?? (named as string | null | undefined) ?? null

      const openable = await openableExtension(lifecycle, moduleId)
      if (!openable.ok) return toolError(openable.code, openable.message)
      const surfacePanels = openable.contributes.panels.filter((panel) => panel.ui === 'surface')
      const panelId = typeof args.panel === 'string' ? args.panel : undefined
      const panel = panelId ? surfacePanels.find((candidate) => candidate.id === panelId) : surfacePanels[0]
      if (!panel)
        return toolError(
          'not_found',
          panelId
            ? `${moduleId} has no surface panel "${panelId}" ("ui": "surface" in its extension.json).`
            : `${moduleId} has no surface panel ("ui": "surface" in its extension.json).`,
        )

      // Who acts: the caller, as `bindDevToolsToCaller` set it for this call, read once for the viewer's life.
      const extensionInvoker = currentInvoker()
      const surfaceInvoker = surfaceInvokerOfCaller(extensionInvoker, context)
      if (!surfaceInvoker)
        return toolError('not_permitted', 'BuildDog cannot tell which client this connection is, so it opens no panel.')
      const invokers: SurfaceInvokers = { surface: surfaceInvoker, extension: extensionInvoker }

      let reader: ReturnType<ReaderModule['createSurfaceReader']>
      try {
        reader = (await loadReader()).createSurfaceReader({
          locale: 'en',
          send: (up) => {
            if (viewer === null) return
            sentEdit = Math.max(sentEdit, up.edit)
            hub.act(connectionId, viewer, up)
          },
          openUrl: (url) => opened.push(`url ${url}`),
          openChat: (id) => opened.push(`chat ${id}`),
          openFile: (file) => opened.push(`file ${file.path}`),
        })
      } catch (error) {
        return toolError(
          'unavailable',
          `BuildDog’s surface reader could not be loaded here: ${error instanceof Error ? error.message : String(error)}`,
        )
      }

      const connectionId = `extension-dev-panel:${randomUUID()}`
      const refusals: string[] = []
      const errors: string[] = []
      const warnings = new Set<string>()
      const unavailable: string[] = []
      const opened: string[] = []
      let viewer: string | null = null
      let sentEdit = 0
      let appliedEdit = 0
      let lastDown = Date.now()
      let gesture = false
      /** The panel kept sending after its first snapshot: a step then waits only for its own actions' answers. */
      let restless = false
      const firstDrawMs = deps.waits?.firstDrawMs ?? FIRST_DRAW_MS
      const stepAnswerMs = deps.waits?.stepAnswerMs ?? STEP_ANSWER_MS
      /** Actions that the window dispatched and the viewer holds until fewer than `MAX_UNANSWERED` wait. */
      const held: Array<{ callback: string; args: unknown[]; edit?: number; gesture: boolean }> = []
      let releasing = false
      const release = (): void => {
        if (releasing) return
        releasing = true
        try {
          while (held.length > 0 && viewer !== null && sentEdit - appliedEdit < MAX_UNANSWERED) {
            const next = held.shift()!
            reader.dispatch(next.callback, next.args, {
              ...(next.edit === undefined ? {} : { edit: next.edit }),
              gesture: next.gesture,
            })
          }
        } finally {
          releasing = false
        }
      }

      const redraw = (): void => {
        const view = reader.view()
        if (!view.ok) {
          errors.push(`BuildDog would not draw this panel: ${view.error}`)
          window.draw(null)
          return
        }
        for (const warning of view.warnings) warnings.add(warning)
        window.draw(view.tree as ComponentNode)
      }
      const push = (payload: StudioSurfacePush): void => {
        if (payload.type === 'unavailable') {
          viewer = null
          unavailable.push(payload.message)
          return
        }
        const received = reader.receive(payload.down)
        lastDown = Date.now()
        if (!received.ok) {
          errors.push(received.error)
          return
        }
        if (payload.viewer !== viewer) sentEdit = 0
        viewer = payload.viewer
        appliedEdit = payload.down.appliedEdit
        if (received.refused !== undefined) refusals.push(received.refused)
        release()
        redraw()
      }
      /**
       * Until the panel answered every action, held ones too, and then sent
       * nothing for a moment. The wait starts again each time the panel answers
       * an action, so long typing is not cut off, up to `STEP_MAX_MS` in all.
       */
      const settled = async (timeoutMs: number): Promise<boolean> => {
        const stop = Date.now() + STEP_MAX_MS
        let deadline = Date.now() + timeoutMs
        let answered = appliedEdit
        while (Date.now() < Math.min(deadline, stop)) {
          const quiet = restless || Date.now() - lastDown >= QUIET_MS
          if (viewer !== null && held.length === 0 && appliedEdit >= sentEdit && quiet) return true
          if (appliedEdit !== answered) {
            answered = appliedEdit
            deadline = Date.now() + timeoutMs
          }
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return false
      }
      const window = createPanelWindow({
        dispatch(callback, callArgs, edit) {
          const granted = gesture
          gesture = false
          held.push({ callback, args: callArgs, ...(edit === undefined ? {} : { edit }), gesture: granted })
          release()
          redraw()
        },
        act: async (run) => {
          run()
          await settled(stepAnswerMs)
          redraw()
        },
        grantGesture: () => {
          gesture = true
        },
        openUrl: (href) => opened.push(`url ${href}`),
        chatRuntimes: [],
      })

      const subscription = hub.open({
        connectionId,
        params: {
          extensionId: moduleId,
          panelId: panel.id,
          workspaceId,
          ...(args.args !== undefined ? { args: args.args as JsonValue } : {}),
        },
        invokers: () => invokers,
        push,
        // Nothing waits to go out: each envelope is applied as it comes.
        backlog: () => ({
          frames: 0,
          bytes: 0,
          connection: { frames: 0, bytes: 0, maxFrames: Number.MAX_SAFE_INTEGER, maxBytes: Number.MAX_SAFE_INTEGER },
        }),
        dropBacklog: () => undefined,
      })
      if (!subscription.ok) {
        reader.dispose()
        return toolError(subscription.code, subscription.message)
      }
      try {
        // The first snapshot: a worker that is not running starts first. A panel that sent nothing is unavailable.
        const firstBy = Date.now() + firstDrawMs
        while (viewer === null && Date.now() < firstBy) await new Promise((resolve) => setTimeout(resolve, 25))
        if (viewer === null)
          return toolError(
            'panel_unavailable',
            unavailable.at(-1) ??
              `${moduleId}'s panel "${panel.id}" sent nothing within ${firstDrawMs / 1000} s. Read extension.dev.events for its worker's log.`,
          )
        // Then a moment with nothing new. A panel that never has one is still drawn as it is now, with a warning,
        // and each step waits only until the panel has answered it.
        if (!(await settled(stepAnswerMs))) {
          if (viewer === null)
            return toolError(
              'panel_unavailable',
              unavailable.at(-1) ?? `${moduleId}'s panel "${panel.id}" stopped answering.`,
            )
          restless = true
          warnings.add(
            `The panel never went quiet: it kept sending changes for ${stepAnswerMs / 1000} s after it was drawn, so this is one moment of it, and each step waited only until the panel answered it.`,
          )
        }
        const done: string[] = []
        for (const [at, step] of steps.entries()) {
          try {
            await runStep(window.controls, step)
          } catch (error) {
            errors.push(`steps[${at}] (${step.action}): ${error instanceof Error ? error.message : String(error)}`)
            break
          }
          if (viewer === null) {
            errors.push(`steps[${at}] (${step.action}): ${unavailable.at(-1) ?? 'the panel stopped answering.'}`)
            break
          }
          done.push(step.action)
        }
        const { lists, leftOut } = boundedLists({ refusals, errors, warnings: [...warnings], opened })
        return toolSuccess({
          moduleId,
          panel: panel.id,
          workspaceId,
          ...(steps.length > 0 ? { stepsDone: done.length } : {}),
          outline: outlinePanel(window.controls.tree()),
          refusals: lists.refusals,
          errors: lists.errors,
          warnings: lists.warnings,
          ...(opened.length > 0 ? { opened: lists.opened } : {}),
          // How many entries of each list above were left out, when any were.
          ...(Object.keys(leftOut).length > 0 ? { leftOut } : {}),
        })
      } finally {
        subscription.close()
        reader.dispose()
      }
    },
  }
}

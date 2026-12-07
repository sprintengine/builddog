// A components panel under test, in Node with no Studio window: the panel's
// own module runs on the real components runtime (atoms, `setup`, renders),
// and this file plays the window that draws it. It checks each render as
// Studio checks it (tree.ts), keeps what the person typed by the same edit
// protocol (componentValue.ts in the app), shows only what Studio would draw
// (the selected tab, an open Collapsible), and carries the panel's host calls
// to the fake Studio of `createFakeFrameHost`, which refuses what Studio
// refuses.
//
//   const view = await mountPanel(panel, { manifest })
//   await view.press({ role: 'button', text: 'Add' })
//   assert.deepEqual(view.errors, [])
//
// `check` renders each components panel through `runPanelScenario`, once per
// scenario a `<entry>.check.ts` file declares with `defineCheck`.

import { COMPONENT_MESSAGES as M, type ComponentStoredValue } from './components/messages.js'
import { installComponentsRuntime, type ComponentsBridge } from './components/index.js'
import type { ComponentsRuntime, PanelModule } from './components/runtime/renderer.js'
import { parseComponentTree, type ComponentNode } from './components/tree.js'
import type { ExtensionFrameEventName } from './events.js'
import type { ExtensionFrameMethod } from './frame.js'
import type { JsonValue } from './json-value.js'
import { panelOpenArgsProblem } from './panels.js'
import type { ModuleChatRuntimeOption } from './conversation.js'
import {
  createFakeFrameHost,
  DEFAULT_FAKE_CHAT_RUNTIMES,
  type FakeFrameHost,
  type FakeFrameHostOptions,
} from './testing.js'
import { createPanelWindow, type PanelControls, type PanelTreeNode } from './testing-window.js'

// ── Inputs ──────────────────────────────────────────────────────────────────

/** A persisted value as an earlier version of the panel stored it, to test `migrate`. */
export type StoredAtomValue = { readonly value: unknown; readonly version: number }

// The values `stored` made: any other object is a plain value stored as version 1.
const madeByStored = new WeakSet<object>()

/** `value` as the atom's `version` (default 1) stored it. */
export function stored(value: unknown, version = 1): StoredAtomValue {
  const made = Object.freeze({ value, version })
  madeByStored.add(made)
  return made
}

function isStored(value: unknown): value is StoredAtomValue {
  return typeof value === 'object' && value !== null && madeByStored.has(value)
}

/** Persisted atoms an earlier run left, by key: a plain value is version 1. */
export type PersistedSeed = { plugin?: Record<string, unknown>; workspace?: Record<string, unknown> }

export type MountPanelOptions = Partial<FakeFrameHostOptions> & {
  /** A fake Studio made beforehand, to share with a worker or another surface. Default: one made from these options. */
  studio?: FakeFrameHost
  /** The panel's id in extension.json. Default: `panel`. */
  panelId?: string
  /** The workspace it is open in; null for none. Default: the fake's first workspace. */
  workspaceId?: string | null
  /**
   * What it was opened with (`ctx.args` on its first run), as the worker's
   * `openPanel` or an agent's `extension.open` hands it. Default: none, as
   * when the person opens it. `open` opens it again with another.
   */
  args?: JsonValue
  /** Default: `light`. */
  theme?: 'light' | 'dark'
  /** Default: `en`. */
  locale?: string
  /** Default: `desktop`. */
  client?: 'desktop' | 'web'
  /** Whether the person can see it (`ctx.visible`). Default: true. */
  visible?: boolean
  persisted?: PersistedSeed
  /**
   * The chat runtimes an AgentPicker lists, as BuildDog's window would: its
   * own list, which the panel never reads. `pick` refuses a runtime that is not
   * available here (unless it is the one already chosen) and a model it does
   * not list. Default: Claude Code and Codex, both installed.
   */
  chatRuntimes?: readonly ModuleChatRuntimeOption[]
}

export type { PanelElement, PanelQuery, PanelTarget, PanelTreeNode } from './testing-window.js'

export type PanelError = { message: string; stack?: string }

export type PanelRefusal = { method: string; code: string; message: string }

export type MountedPanel = PanelControls & {
  /** The fake Studio behind the panel: its calls, toasts, logs, opened URLs. */
  readonly studio: FakeFrameHost
  /** What the panel threw, and renders Studio would refuse. */
  readonly errors: PanelError[]
  /** Props and components Studio would drop, once each. */
  readonly warnings: string[]
  /** Every call Studio refused, even one the panel caught. */
  readonly refusals: PanelRefusal[]
  /** Its persisted atoms as stored (`plugin`, this workspace's), and its storage. */
  readonly persisted: {
    plugin: Record<string, unknown>
    workspace: Record<string, unknown>
    storage: Record<string, unknown>
  }
  /** Deliver `theme` (`{ colorScheme }`) or one of Studio's events. */
  emit(event: 'theme' | ExtensionFrameEventName, payload?: unknown): Promise<void>
  /** The worker's event (`MainHost.emit`), as `worker.on(topic)` hears it. */
  post(topic: string, payload?: unknown): Promise<void>
  /** Open it again with a new argument while it runs: `ctx.args` changes, and `on('open')` hears `{ args }`. */
  open(args: JsonValue): Promise<void>
  setVisible(visible: boolean): Promise<void>
  rerender(): Promise<void>
  /** Resolves once the panel's renders, host calls and persisted writes are done. */
  settled(): Promise<void>
  /** End the run: `setup`'s cleanup runs. */
  unmount(): Promise<void>
}

/**
 * Boot a components panel as Studio does and resolve once it has drawn:
 * persisted atoms load, `setup` runs, then the first render. `panel` is the
 * module (`import * as panel from './panel'`) or its component. One panel runs
 * at a time; mounting another ends the one before.
 */
export async function mountPanel(
  panel: PanelModule | ((props: Record<string, never>) => unknown),
  options: MountPanelOptions = {},
): Promise<MountedPanel> {
  const studio =
    options.studio ??
    createFakeFrameHost({
      ...options,
      ...(options.moduleId || options.manifest || options.main ? {} : { moduleId: 'local.extension' }),
      colorScheme: options.theme ?? 'light',
    } as FakeFrameHostOptions)
  if (options.studio && options.theme) studio.setColorScheme(options.theme)
  const panelId = options.panelId ?? 'panel'
  const workspaceId =
    options.workspaceId === null ? undefined : (options.workspaceId ?? studio.services.workspaces.all()[0]?.id)
  const seed = (scope: 'plugin' | 'workspace', values: Record<string, unknown> | undefined) => {
    if (!values) return
    const entries: Record<string, ComponentStoredValue> = {}
    for (const [key, value] of Object.entries(values))
      entries[key] = isStored(value) ? { version: value.version, value: value.value } : { version: 1, value }
    if (scope === 'workspace' && !workspaceId) throw new Error('Workspace atoms need a panel open in a workspace.')
    studio.seedAtoms(scope, entries, scope === 'workspace' ? workspaceId : undefined)
  }
  seed('plugin', options.persisted?.plugin)
  seed('workspace', options.persisted?.workspace)

  if (options.args !== undefined) {
    const problem = panelOpenArgsProblem(options.args)
    if (problem) throw new Error(`A panel cannot be opened with this: ${problem}.`)
  }
  const opening = options.args !== undefined ? { args: structuredClone(options.args) } : {}
  const surface = { point: 'panels' as const, id: panelId, ...(workspaceId ? { workspaceId } : {}), ...opening }
  const frameStudio = studio.studio(surface)
  const errors: PanelError[] = []
  const warnings = new Set<string>()
  const refusals: PanelRefusal[] = []
  const toGuest = new Map<string, Set<(payload: unknown) => void>>()
  const inFlight = new Set<Promise<unknown>>()
  let activity = 0
  let revision = 0
  let ended = false
  const chatRuntimes = structuredClone([...(options.chatRuntimes ?? DEFAULT_FAKE_CHAT_RUNTIMES)])

  const refused = (method: string, code: string, message: string) => {
    if (!refusals.some((each) => each.method === method && each.code === code && each.message === message))
      refusals.push({ method, code, message })
  }

  const bridge: ComponentsBridge = {
    post(event, payload) {
      activity += 1
      receive(event, payload as Record<string, unknown>)
    },
    on(event, handler) {
      if (event === 'theme') return frameStudio.on('theme', handler as never)
      let set = toGuest.get(event)
      if (!set) toGuest.set(event, (set = new Set()))
      set.add(handler)
      const owned = set
      return { dispose: () => owned.delete(handler) }
    },
    call(method, params) {
      activity += 1
      const call = frameStudio.host
        .call(method as ExtensionFrameMethod, params as never)
        .then((answer: unknown) => {
          const record = answer as { ok?: unknown; code?: unknown; message?: unknown } | null
          // A worker's own `ok: false` is its answer, not a refusal by Studio.
          if (record?.ok === false && typeof record.code === 'string' && !method.startsWith('worker.'))
            refused(method, record.code, String(record.message ?? ''))
          return answer
        })
        .catch((error: { code?: unknown; message?: unknown }) => {
          refused(method, typeof error?.code === 'string' ? error.code : 'unavailable', String(error?.message ?? error))
          throw error
        })
      const tracked = call.finally(() => {
        inFlight.delete(tracked)
        activity += 1
      })
      tracked.catch(() => undefined)
      inFlight.add(tracked)
      return call
    },
    has: (method) => frameStudio.host.has(method),
    listen: (event, handler) => frameStudio.on(event as never, handler as never),
    surface: { id: panelId, ...(workspaceId ? { workspaceId } : {}), ...opening },
    get colorScheme() {
      return frameStudio.theme.colorScheme
    },
    locale: options.locale ?? 'en',
    client: options.client ?? 'desktop',
  }

  const send = (event: string, payload: unknown) => {
    for (const handler of [...(toGuest.get(event) ?? [])]) handler(payload)
  }

  function receive(event: string, payload: Record<string, unknown>): void {
    if (event === M.error) {
      errors.push({
        message: String(payload.message ?? ''),
        ...(typeof payload.stack === 'string' ? { stack: payload.stack } : {}),
      })
      return
    }
    if (event !== M.render) return
    const at = payload.revision as number
    const checked = parseComponentTree(payload.tree)
    if (!checked.ok) {
      errors.push({ message: `BuildDog would not draw this render: ${checked.error}` })
      send(M.ack, { document: payload.document, revision: at, accepted: false })
      return
    }
    for (const warning of checked.warnings) warnings.add(warning)
    if (checked.tree?.type === 'Unsupported') warnings.add(`unknown component ${checked.tree.props.name}`)
    revision = at
    window.draw(checked.tree && checked.tree.type !== 'Unsupported' ? (checked.tree as ComponentNode) : null)
    send(M.ack, { document: payload.document, revision: at, accepted: true })
  }

  function dispatch(callback: string, args: unknown[], edit?: number): void {
    send(M.event, {
      document: runtime.document,
      revision,
      callback,
      args,
      ...(edit === undefined ? {} : { edit }),
    })
  }

  // ── Settling ──
  async function settled(): Promise<void> {
    for (let round = 0; round < 200; round++) {
      const before = activity
      await new Promise((done) => setTimeout(done, 0))
      runtime.flush()
      if (inFlight.size > 0) await Promise.allSettled([...inFlight])
      if (activity === before && inFlight.size === 0) return
    }
  }

  async function act(run: () => void): Promise<void> {
    if (ended) throw new Error('The panel was unmounted.')
    run()
    await settled()
  }

  const window = createPanelWindow({
    dispatch,
    act,
    grantGesture: () => studio.grantGesture(),
    openUrl: (href) => studio.openedUrls.push(href),
    chatRuntimes,
  })

  const runtime: ComponentsRuntime = installComponentsRuntime({
    bridge,
    // Renders follow at once: a test has no display frame to wait for.
    schedule: (flush, delayMs) => (delayMs > 0 ? setTimeout(flush, 0) : queueMicrotask(flush)),
  })
  runtime.hydrate({ visible: options.visible ?? true })
  try {
    await runtime.boot(typeof panel === 'function' ? { default: panel } : panel)
  } catch (error) {
    errors.push({
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    })
  }
  await settled()

  const persisted = () => {
    const atoms = studio.atoms()
    const values = (stored: Record<string, ComponentStoredValue> | undefined) =>
      Object.fromEntries(Object.entries(stored ?? {}).map(([key, entry]) => [key, entry.value]))
    const storage = studio.services.storage
    return {
      plugin: values(atoms.plugin),
      workspace: values(workspaceId ? atoms.workspace[workspaceId] : undefined),
      storage: Object.fromEntries(storage.keys().map((key) => [key, storage.peek(key)])),
    }
  }

  const view: MountedPanel = {
    ...window.controls,
    studio,
    errors,
    get warnings() {
      return [...warnings]
    },
    refusals,
    get persisted() {
      return persisted()
    },
    emit: (event, payload) =>
      act(() => {
        if (event === 'theme') {
          const scheme = (payload as { colorScheme?: unknown } | undefined)?.colorScheme
          if (scheme !== 'light' && scheme !== 'dark') throw new Error('theme takes { colorScheme: "light" | "dark" }.')
          studio.setColorScheme(scheme)
        } else studio.studioEvent(event, payload as never)
      }),
    post: (topic, payload) => act(() => studio.emit(topic, payload)),
    open: (args) => act(() => studio.open(args, { panel: panelId, ...(workspaceId ? { workspaceId } : {}) })),
    setVisible: (visible) => act(() => send(M.visibility, { visible })),
    rerender: () => act(() => runtime.rerender()),
    settled,
    async unmount() {
      if (ended) return
      runtime.flush()
      await settled()
      runtime.dispose()
      ended = true
      window.draw(null)
      await Promise.allSettled([...inFlight])
    },
  }

  return view
}

// ── check's scenarios ───────────────────────────────────────────────────────

/** One state `check` renders a panel in. Everything is optional: `{}` is an empty Studio. */
export type CheckScenario = Pick<
  MountPanelOptions,
  | 'results'
  | 'settings'
  | 'secrets'
  | 'workspaces'
  | 'files'
  | 'backlogItems'
  | 'invoker'
  | 'persisted'
  | 'theme'
  | 'visible'
  | 'workspaceId'
> & {
  /** The extension's storage, by key, as an earlier run left it. */
  storage?: Record<string, unknown>
  /** Studio's events and the theme, delivered in order after the first draw. */
  events?: Array<{ event: 'theme' | ExtensionFrameEventName; payload?: unknown }>
}

/** A panel's check scenarios, by name: the default export of `<entry>.check.ts`. */
export function defineCheck<S extends Record<string, CheckScenario>>(scenarios: S): S {
  return scenarios
}

export type PanelScenarioResult = {
  errors: PanelError[]
  warnings: string[]
  refusals: PanelRefusal[]
  /** What the panel drew, in a few lines. */
  summary: string[]
  tree: PanelTreeNode | null
}

/** Render `panel` in one scenario as `check` does, and say what it drew and what went wrong. */
export async function runPanelScenario(
  panel: PanelModule,
  scenario: CheckScenario,
  base: Partial<FakeFrameHostOptions> & { panelId: string },
): Promise<PanelScenarioResult> {
  const studio = createFakeFrameHost({
    ...base,
    ...(scenario.results ? { results: scenario.results } : {}),
    ...(scenario.settings ? { settings: scenario.settings } : {}),
    ...(scenario.secrets ? { secrets: scenario.secrets } : {}),
    ...(scenario.workspaces ? { workspaces: scenario.workspaces } : {}),
    ...(scenario.files ? { files: scenario.files } : {}),
    ...(scenario.backlogItems ? { backlogItems: scenario.backlogItems } : {}),
    ...(scenario.invoker ? { invoker: scenario.invoker } : {}),
    colorScheme: scenario.theme ?? 'light',
  } as FakeFrameHostOptions)
  for (const [key, value] of Object.entries(scenario.storage ?? {})) studio.services.storage.seed(key, value)
  const view = await mountPanel(panel, {
    studio,
    panelId: base.panelId,
    ...(scenario.persisted ? { persisted: scenario.persisted } : {}),
    ...(scenario.visible === undefined ? {} : { visible: scenario.visible }),
    ...(scenario.workspaceId === undefined ? {} : { workspaceId: scenario.workspaceId }),
  })
  for (const each of scenario.events ?? []) {
    try {
      await view.emit(each.event, each.payload)
    } catch (error) {
      view.errors.push({ message: `event ${each.event}: ${error instanceof Error ? error.message : String(error)}` })
    }
  }
  const tree = view.tree()
  const result: PanelScenarioResult = {
    errors: dedupe(view.errors, (each) => each.message),
    warnings: view.warnings,
    refusals: [...view.refusals],
    summary: summarizePanel(tree),
    tree,
  }
  await view.unmount()
  return result
}

function dedupe<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const id = key(item)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function textOf(node: PanelTreeNode | string): string {
  if (typeof node === 'string') return node
  return node.children.map(textOf).join('').replace(/\s+/gu, ' ').trim()
}

const WARNING_TONES = new Set(['danger', 'warning'])

/** A few lines on what a tree draws: headings, notices, empty states, tables and trees, tabs, loading, warnings. */
export function summarizePanel(tree: PanelTreeNode | null): string[] {
  if (!tree) return ['nothing drawn']
  const lines: string[] = []
  const visit = (node: PanelTreeNode | string) => {
    if (typeof node === 'string') return
    const p = node.props
    switch (node.type) {
      case 'Heading':
        lines.push(`heading: ${textOf(node)}`)
        break
      case 'Callout':
        lines.push(`${String(p.tone ?? 'neutral')} callout: ${[p.title, textOf(node)].filter(Boolean).join(' — ')}`)
        break
      case 'EmptyState':
        lines.push(`empty state: ${String(p.title ?? '')}`)
        break
      case 'Table': {
        const rows = Array.isArray(p.rows) ? p.rows.length : 0
        lines.push(
          `table "${String(p.label ?? '')}": ${rows} row${rows === 1 ? '' : 's'}${p.loading === true ? ', loading' : ''}${p.hasMore === true ? ', more to load' : ''}`,
        )
        break
      }
      case 'Tree': {
        let count = 0
        const pending = [...((p.items ?? []) as Array<{ children?: unknown[] }>)]
        for (let item = pending.shift(); item; item = pending.shift()) {
          count += 1
          pending.push(...((item.children ?? []) as Array<{ children?: unknown[] }>))
        }
        lines.push(`tree "${String(p.label ?? '')}": ${count} item${count === 1 ? '' : 's'}`)
        break
      }
      case 'Tabs': {
        const tabs = node.children.filter(
          (child): child is PanelTreeNode => typeof child === 'object' && child.type === 'Tab',
        )
        const value = p.value ?? p.defaultValue ?? tabs[0]?.props.value
        const tab = tabs.find((each) => each.props.value === value)
        lines.push(`tabs "${String(p.label ?? '')}": ${String(tab?.props.label ?? value ?? '')} selected`)
        break
      }
      case 'Skeleton':
      case 'Spinner':
        lines.push(`loading${typeof p.label === 'string' ? `: ${p.label}` : ''}`)
        break
      case 'Text':
        if (WARNING_TONES.has(String(p.tone))) lines.push(`${String(p.tone)} text: ${textOf(node)}`)
        break
      case 'Box':
        if (WARNING_TONES.has(String(p.border)) || WARNING_TONES.has(String(p.background)))
          lines.push(`${String(WARNING_TONES.has(String(p.border)) ? p.border : p.background)} box: ${textOf(node)}`)
        break
      case 'Lane': {
        const cards = node.children.filter((child) => typeof child === 'object' && child.type === 'BoardCard').length
        const shown = typeof p.count === 'number' ? p.count : cards
        lines.push(
          `lane "${String(p.title ?? '')}": ${shown} card${shown === 1 ? '' : 's'}${cards === 0 && typeof p.emptyText === 'string' ? ` (${p.emptyText})` : ''}${p.acceptsDrop === false ? ', takes no drops' : ''}`,
        )
        break
      }
      case 'StackedProgress': {
        const parts = [
          [p.done, 'done'],
          [p.inReview, 'in review'],
          [p.inProgress, 'in progress'],
          [p.remaining, 'remaining'],
        ].filter(([amount]) => typeof amount === 'number' && amount > 0)
        lines.push(
          `progress "${String(p.label ?? '')}": ${parts.map(([amount, word]) => `${amount} ${word}`).join(', ') || 'nothing yet'}`,
        )
        break
      }
      case 'Unsupported':
        lines.push(`placeholder: ${String(p.name ?? '')}`)
        break
    }
    node.children.forEach(visit)
  }
  visit(tree)
  return lines.length > 0 ? lines.slice(0, 40) : [`${tree.type}: ${textOf(tree).slice(0, 120)}`]
}

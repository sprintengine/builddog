// A surface panel under test, in Node with no Studio window: a headless
// viewer that subscribes to the panel as a client of BuildDog does, runs the
// real surface reader on what the worker sends, and draws the reader's tree
// in the test window (testing-window.ts). A test
// presses, types, chooses and moves as the person does, and the viewer's
// actions go back up to the worker's handlers.
//
//   const fake = createFakeMainHost({ manifest })
//   await activate(fake.host)
//   const view = await openSurface(fake, { panelId: 'board' })
//   await view.press({ role: 'button', text: 'Add' })
//   assert.equal(view.find({ type: 'BoardCard' })?.text, 'New task')
//
// The reader is BuildDog's own. In the SDK that is published, it comes
// bundled in `dist/surface-reader.js` with the A2UI package that it wraps, and
// this file is the only one that loads it, so neither is the SDK's API and
// neither joins an author's dependencies. In this repository the reader is
// loaded from its source.
//
// The reader numbers each action and keeps a local change (a board's move)
// drawn until the worker answers it, so a test sees what a person sees: the
// card where it was dropped at once, and back where it came from if the worker
// refuses the move.

import { SURFACE_VIEW_STATE } from './components/surface-catalog.js'
import { CHAT_QUOTE_MAX_CHARS } from './chat-quote.js'
import { readSurfaceDoorNav, SURFACE_DOOR_NAV_SELECTED_PATH, type ExtensionDoorNav } from './door-nav.js'
import type { ComponentNode } from './components/tree.js'
import type { JsonValue } from './json-value.js'
import type { SurfaceDown, SurfaceUp } from './surfaces/envelope.js'
import {
  IMAGE_NOT_DRAWN,
  SURFACE_PANEL_LIMITS,
  type SurfaceInvoker,
  type SurfacePanelServer,
} from './surfaces/panel.js'
import {
  createFakeMainHost,
  DEFAULT_FAKE_CHAT_RUNTIMES,
  type FakeMainHost,
  type FakeMainHostOptions,
} from './testing.js'
import { runAsViewer } from './testing-invocations.js'
import { createPanelWindow, type PanelControls, type PanelTreeNode } from './testing-window.js'
import type { ModuleChatRuntimeOption } from './conversation.js'

// ── The reader, as the viewer uses it ───────────────────────────────────────

/** What the viewer uses of `@builddog/surface-reader`; test/surface-board.test.tsx holds it to the real one. */
export type HeadlessSurfaceReader = {
  receive(down: SurfaceDown): { ok: true; refused?: string } | { ok: false; error: string }
  view(): { ok: true; tree: unknown; warnings: string[] } | { ok: false; error: string }
  dispatch(callback: string, args: readonly unknown[], options?: { edit?: number; gesture?: boolean }): void
  act(name: string, context: Record<string, unknown>, write?: { path: string; value: unknown }): void
  read(path?: string): unknown
  readonly pendingEdits: readonly number[]
  dispose(): void
}

export type HeadlessSurfaceReaderModule = {
  createSurfaceReader(options: {
    send(up: SurfaceUp): void
    openUrl?(url: string): void
    openChat?(chat: { id: string; workspaceId?: string; item?: string }): void
    openFile?(file: { path: string; line?: number; column?: number; workspaceId?: string }): void
    quoteInChat?(quote: { id: string; workspaceId?: string; text: string }): void
    locale?: string
    timeZone?: string
  }): HeadlessSurfaceReader
}

let readerModule: Promise<HeadlessSurfaceReaderModule> | null = null

/** The reader: bundled beside this file in the published SDK, from its source in this repository. */
function loadReader(): Promise<HeadlessSurfaceReaderModule> {
  readerModule ??= (async () => {
    // Variables, so that neither TypeScript nor a bundler follows them.
    const bundled = './surface-reader.js'
    const source = '../../surface-reader/src/index.ts'
    try {
      return (await import(/* @vite-ignore */ bundled)) as HeadlessSurfaceReaderModule
    } catch (bundledError) {
      try {
        return (await import(/* @vite-ignore */ source)) as HeadlessSurfaceReaderModule
      } catch {
        throw new Error(
          `The testing kit could not load BuildDog's surface reader: ${bundledError instanceof Error ? bundledError.message : String(bundledError)}`,
        )
      }
    }
  })()
  return readerModule
}

// ── Opening one ─────────────────────────────────────────────────────────────

/** A panel made with `definePanel`, or anything else that serves one. */
export type SurfacePanelUnderTest = {
  readonly id: string
  readonly server: SurfacePanelServer
  settled?(): Promise<void>
}

export type OpenSurfaceOptions = {
  /** The panel's id in extension.json, when the source is a fake main host. Default: the first that it registered. */
  panelId?: string
  /** The workspace whose pane draws it; null for none. Default: the fake's first workspace, or null. */
  workspaceId?: string | null
  /** The agent whose chat is in front as the viewer opens the panel. Default: none. */
  agentId?: string
  /** What `openPanel` handed it: it arrives in the panel's view model. */
  args?: JsonValue
  /** Who the viewer is. Default: the person on their own machine, who may do anything. */
  invoker?: SurfaceInvoker
  /** The host's id for this viewer. Default: `viewer-1`, `viewer-2` and so on. */
  viewerId?: string
  /** Default: `en`. */
  locale?: string
  /** The zone that `formatDate` shows. Default: the machine's. */
  timeZone?: string
  /** The chat runtimes that an AgentPicker lists. Default: Claude Code and Codex, both installed. */
  chatRuntimes?: readonly ModuleChatRuntimeOption[]
}

/** A refusal of one of the viewer's edits, with the worker's sentence. */
export type SurfaceRefusal = { edit: number; sentence: string }

export type OpenedSurface = PanelControls & {
  /**
   * The host's id for the viewer's subscription now. When the panel closes a
   * subscription, the viewer subscribes again under a new id, as BuildDog
   * does: the first id, then `<id>~2`, `<id>~3` and so on.
   */
  readonly viewerId: string
  /** How many times the panel closed the viewer's subscription, which it then subscribed again. */
  readonly resubscribed: number
  readonly surfaceId: string
  /** Every message that the worker sent this viewer, in order, delivered or held. */
  readonly received: readonly SurfaceDown[]
  /** Every message that this viewer sent the worker, in order. */
  readonly sent: readonly SurfaceUp[]
  /** The revision of the shared model that the viewer has applied. */
  readonly revision: number
  /** The newest of this viewer's edits that the worker has answered. */
  readonly appliedEdit: number
  /** The viewer's edits that the worker refused, with its sentences. */
  readonly refusals: readonly SurfaceRefusal[]
  /** Messages that the reader refused, and trees that BuildDog would not draw. */
  readonly errors: readonly string[]
  /** What the reader and the catalogue's checker warned of, once each. */
  readonly warnings: readonly string[]
  /** Addresses that `openUrl` opened. */
  readonly openedUrls: readonly string[]
  /** Chats that `openChat` brought to the front: the agent's id, with the workspace and the item when the press named them. */
  readonly openedChats: readonly { id: string; workspaceId?: string; item?: string }[]
  /**
   * Quotes that `quoteInChat` put in a chat's message box, with the workspace
   * when the press named one. A text of more than 8,000 characters is not
   * among them: BuildDog refuses it, so it is in `errors`.
   */
  readonly chatQuotes: readonly { id: string; workspaceId?: string; text: string }[]
  /** Files that `openFile` brought to the front, with the workspace when the press named one. */
  readonly openedFiles: readonly { path: string; line?: number; column?: number; workspaceId?: string }[]
  /** The viewer's edits that the worker has not answered yet, oldest first. */
  readonly pendingEdits: readonly number[]
  /** The value at a path of the viewer's copy of the surface's data: the shared model and its own `/view`. */
  read(path?: string): unknown
  /**
   * A surface door's list, as the window's sidebar draws it: the model's
   * `/nav`, with the row that this viewer selected. Null while the model holds
   * none. A list that BuildDog would not draw is null too, and its problem is
   * in `errors`.
   */
  nav(): ExtensionDoorNav | null
  /** The person pressed row `id` of the door's list: it is selected here at once, and the worker hears `nav.select`. */
  selectNavRow(id: string): Promise<void>
  /** The person pressed the list's `create` row: the worker hears `nav.create`. */
  pressNavCreate(): Promise<void>
  /** The person chose `action` in the menu of row `id`: the worker hears `nav.menu`. */
  chooseNavMenu(id: string, action: string): Promise<void>
  /** Hold what the worker sends, as a slow connection does: the viewer draws nothing new until `release`. */
  hold(): void
  /** Deliver what was held, in order, and wait for the panel to settle. */
  release(): Promise<void>
  /** `openPanel` names this panel again: its view model starts again from `args`. */
  open(args?: JsonValue): Promise<void>
  /** Resolves once the viewer's actions are handled and what the worker sent for them is drawn. */
  settled(): Promise<void>
  /** The viewer goes: it unsubscribes. */
  close(): Promise<void>
}

let viewerCount = 0

function isFakeMainHost(value: unknown): value is FakeMainHost {
  return typeof value === 'object' && value !== null && 'panels' in value && 'host' in value
}

/**
 * Open a surface panel in a headless viewer and resolve once it has drawn.
 * `source` is a fake main host whose worker registered the panel, or the
 * panel itself (`definePanel`'s answer). Open several to test viewers side
 * by side: each has its own view model and sees the others' changes.
 */
export async function openSurface(
  source: FakeMainHost | SurfacePanelUnderTest,
  options: OpenSurfaceOptions = {},
): Promise<OpenedSurface> {
  let server: SurfacePanelServer
  let settlePanel: () => Promise<void>
  let workspaceId: string | null
  if (isFakeMainHost(source)) {
    const panelId = options.panelId ?? source.panels.registered()[0]
    if (panelId === undefined) throw new Error('The worker registered no surface panel (host.registerPanels).')
    server = source.panels.server(panelId)
    settlePanel = () => source.panels.settled()
    // A door is in no workspace, as BuildDog opens it.
    workspaceId =
      options.workspaceId !== undefined
        ? options.workspaceId
        : source.panels.door(panelId)
          ? null
          : (source.services.workspaces.all()[0]?.id ?? null)
  } else {
    server = source.server
    // A server that cannot say when it has sent everything is given its flush interval.
    settlePanel = source.settled
      ? () => source.settled!()
      : () => new Promise((done) => setTimeout(done, SURFACE_PANEL_LIMITS.flushIntervalMs + 10))
    workspaceId = options.workspaceId ?? null
  }
  const { createSurfaceReader } = await loadReader()
  const firstId = options.viewerId ?? `viewer-${(viewerCount += 1)}`
  let viewerId = firstId
  let resubscribed = 0
  const received: SurfaceDown[] = []
  const sent: SurfaceUp[] = []
  const refusals: SurfaceRefusal[] = []
  const errors: string[] = []
  const warnings = new Set<string>()
  const openedUrls: string[] = []
  const openedChats: { id: string; workspaceId?: string; item?: string }[] = []
  const chatQuotes: { id: string; workspaceId?: string; text: string }[] = []
  const openedFiles: { path: string; line?: number; column?: number; workspaceId?: string }[] = []
  const held: SurfaceDown[] = []
  const inFlight = new Set<Promise<unknown>>()
  let holding = false
  let closed = false
  let surfaceId = ''
  // Who the viewer is: the host hands it over at the subscribe and again with each action.
  const invoker = options.invoker ?? { clientId: 'owner', grants: [] }
  let revision = 0
  let appliedEdit = 0
  // The window grants a press a gesture just before it dispatches the press.
  let gesture = false

  const reader = createSurfaceReader({
    locale: options.locale ?? 'en',
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    openUrl: (url) => openedUrls.push(url),
    openChat: (chat) => openedChats.push(structuredClone(chat)),
    openFile: (file) => openedFiles.push(structuredClone(file)),
    quoteInChat(quote) {
      if (quote.text.length > CHAT_QUOTE_MAX_CHARS)
        errors.push(
          `quoteInChat takes a text of at most ${CHAT_QUOTE_MAX_CHARS} characters, and this one has ${quote.text.length}.`,
        )
      else chatQuotes.push(structuredClone(quote))
    },
    send(up) {
      sent.push(up)
      // The action runs as the viewer until it has answered, as BuildDog runs it.
      const handled = runAsViewer(invoker, () => server.receive(viewerId, up, invoker)).catch((error: unknown) => {
        errors.push(`The panel failed on an action: ${error instanceof Error ? error.message : String(error)}`)
      })
      inFlight.add(handled)
      void handled.finally(() => inFlight.delete(handled))
    },
  })

  /** The components that the worker sent, by id, as the last message that named each had it. */
  const sentComponents = new Map<string, Record<string, unknown>>()

  /**
   * A closed overlay is still drawn, and one whose required prop is not valid
   * is a placeholder even while it is closed. The reader says only that a
   * prop is invalid, so the viewer says why it matters and what to do.
   */
  function closedOverlayWarnings(node: unknown, readerWarnings: readonly string[]): void {
    if (typeof node !== 'object' || node === null) return
    const { type, key, props, children } = node as {
      type?: string
      key?: string
      props?: Record<string, unknown>
      children?: unknown[]
    }
    const name = type === 'Unsupported' ? props?.name : undefined
    if (typeof name === 'string' && Object.hasOwn(SURFACE_VIEW_STATE, name)) {
      const open = key === undefined ? undefined : sentComponents.get(key)?.open
      const path = typeof open === 'object' && open !== null ? (open as { '@path'?: unknown })['@path'] : undefined
      if (typeof path === 'string' && reader.read(path) !== true) {
        const why = readerWarnings.find((warning) => warning.startsWith(`${name}:`))
        warnings.add(
          `The ${name} "${key}" is closed, and it is still a placeholder${why ? ` (${why})` : ''}. A closed overlay's required props must still be valid: start the view with values that they take.`,
        )
      }
    }
    for (const child of children ?? []) closedOverlayWarnings(child, readerWarnings)
  }

  /** Whether a drawn tree holds an Image, which a surface panel does not draw yet. */
  function holdsImage(node: unknown): boolean {
    if (typeof node !== 'object' || node === null) return false
    const { type, children } = node as { type?: string; children?: unknown[] }
    return type === 'Image' || (children ?? []).some(holdsImage)
  }

  function redraw(): void {
    const view = reader.view()
    if (!view.ok) {
      errors.push(`BuildDog would not draw this surface: ${view.error}`)
      window.draw(null)
      return
    }
    for (const warning of view.warnings) warnings.add(warning)
    closedOverlayWarnings(view.tree, view.warnings)
    if (holdsImage(view.tree)) warnings.add(IMAGE_NOT_DRAWN)
    const tree = view.tree as { type: string; props: Record<string, unknown> } | null
    if (tree?.type === 'Unsupported') warnings.add(`unknown component ${String(tree.props.name)}`)
    window.draw(tree && tree.type !== 'Unsupported' ? (tree as ComponentNode) : null)
  }

  function deliver(down: SurfaceDown): void {
    surfaceId = down.surface
    for (const message of down.messages ?? []) {
      const listed = (message as { updateComponents?: { components?: unknown } }).updateComponents?.components
      if (Array.isArray(listed))
        for (const each of listed as Array<Record<string, unknown>>)
          if (typeof each?.id === 'string') sentComponents.set(each.id, each)
    }
    const result = reader.receive(down)
    if (!result.ok) {
      errors.push(result.error)
      return
    }
    // A createSurface starts a subscription, and with it the count of answered actions.
    const starts = (down.messages ?? []).some((message) => Object.hasOwn(message, 'createSurface'))
    revision = Math.max(revision, down.revision)
    appliedEdit = starts ? down.appliedEdit : Math.max(appliedEdit, down.appliedEdit)
    if (result.refused !== undefined) refusals.push({ edit: down.appliedEdit, sentence: result.refused })
  }

  async function settled(): Promise<void> {
    for (let round = 0; round < 100; round++) {
      const before = received.length + sent.length
      if (inFlight.size > 0) await Promise.allSettled([...inFlight])
      await settlePanel()
      await new Promise((done) => setTimeout(done, 0))
      if (inFlight.size === 0 && received.length + sent.length === before) break
    }
    redraw()
  }

  async function act(run: () => void | Promise<void>): Promise<void> {
    if (closed) throw new Error('The viewer was closed.')
    await run()
    await settled()
  }

  // Each problem with a door's list is said once.
  const navProblems = new Set<string>()
  function nav(): ExtensionDoorNav | null {
    const read = readSurfaceDoorNav((path) => reader.read(path))
    if (read.problem !== null && !navProblems.has(read.problem)) {
      navProblems.add(read.problem)
      errors.push(read.problem)
    }
    return read.nav
  }
  /** The row `id` of the door's list, or a sentence that says why there is none. */
  function navRow(id: string) {
    const list = nav()
    if (!list) throw new Error('The door has no list: its worker keeps one in the model at /nav.')
    const row = list.items.find((item) => item.id === id)
    if (!row) throw new Error(`The door's list has no row "${id}".`)
    return row
  }

  const window = createPanelWindow({
    dispatch(callback, args, edit) {
      const granted = gesture
      gesture = false
      reader.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture: granted })
      // What the reader wrote to its own copy is drawn at once, before the worker answers.
      redraw()
    },
    act,
    // A press that a test makes is one that a person aimed at and clicked, so it is granted.
    grantGesture: () => {
      gesture = true
    },
    openUrl: (href) => openedUrls.push(href),
    chatRuntimes: structuredClone([...(options.chatRuntimes ?? DEFAULT_FAKE_CHAT_RUNTIMES)]),
  })

  /** Subscribes under the id that the viewer has now. When the panel closes it, the viewer subscribes again under a new id. */
  async function subscribe(): Promise<void> {
    const id = viewerId
    let ended = false
    await server.subscribe({
      id,
      workspaceId,
      ...(options.agentId === undefined ? {} : { agentId: options.agentId }),
      ...(options.args === undefined ? {} : { args: options.args }),
      invoker,
      send(down) {
        if (closed || ended) return
        received.push(down)
        if (holding) held.push(down)
        else {
          deliver(down)
          redraw()
        }
      },
      close() {
        if (closed || ended) return
        ended = true
        resubscribed += 1
        viewerId = `${firstId}~${resubscribed + 1}`
        const again = subscribe().catch((error: unknown) => {
          errors.push(`The viewer could not subscribe again: ${error instanceof Error ? error.message : String(error)}`)
        })
        inFlight.add(again)
        void again.finally(() => inFlight.delete(again))
      },
    })
  }

  await subscribe()
  await settled()

  return {
    ...window.controls,
    get viewerId() {
      return viewerId
    },
    get resubscribed() {
      return resubscribed
    },
    get surfaceId() {
      return surfaceId
    },
    received,
    sent,
    get revision() {
      return revision
    },
    get appliedEdit() {
      return appliedEdit
    },
    refusals,
    errors,
    get warnings() {
      return [...warnings]
    },
    openedUrls,
    openedChats,
    chatQuotes,
    openedFiles,
    get pendingEdits() {
      return [...reader.pendingEdits]
    },
    read: (path) => structuredClone(reader.read(path)),
    nav,
    selectNavRow: (id) =>
      act(() => {
        navRow(id)
        reader.act('nav.select', { id }, { path: SURFACE_DOOR_NAV_SELECTED_PATH, value: id })
      }),
    pressNavCreate: () =>
      act(() => {
        if (!nav()?.create) throw new Error('The door\'s list has no "create" row.')
        reader.act('nav.create', {})
      }),
    chooseNavMenu: (id, action) =>
      act(() => {
        if (!navRow(id).menu?.some((item) => item.id === action))
          throw new Error(`The menu of row "${id}" has no item "${action}".`)
        reader.act('nav.menu', { id, action })
      }),
    hold() {
      holding = true
    },
    async release() {
      holding = false
      for (const down of held.splice(0)) deliver(down)
      redraw()
      await settled()
    },
    open: (args) => act(() => server.reopen(viewerId, args)),
    settled,
    async close() {
      if (closed) return
      await settled()
      closed = true
      server.unsubscribe(viewerId)
      reader.dispose()
    },
  }
}

// ── check's scenarios ───────────────────────────────────────────────────────

/** What `check` reports of one scenario: what went wrong, and what the panel drew. */
export type PanelScenarioResult = {
  errors: Array<{ message: string; stack?: string }>
  warnings: string[]
  refusals: Array<{ method: string; code: string; message: string }>
  /** What the panel drew, in a few lines. */
  summary: string[]
  tree: PanelTreeNode | null
}

/** One state `check` opens a surface panel in: the worker's fake host, and the viewer. `{}` is an empty Studio. */
export type SurfaceCheckScenario = Pick<FakeMainHostOptions, 'workspaces' | 'storage' | 'appState' | 'chatRuntimes'> &
  Pick<OpenSurfaceOptions, 'workspaceId' | 'args' | 'invoker' | 'locale' | 'timeZone'>

/** A surface panel's check scenarios, by name: the default export of `<panel id>.check.ts` beside the worker. */
export function defineSurfaceCheck<S extends Record<string, SurfaceCheckScenario>>(scenarios: S): S {
  return scenarios
}

/**
 * Activate the worker against a fake host made for `scenario`, open `panelId`
 * in a headless viewer as `check` does, and say what it drew and what went
 * wrong. `activate` is the worker's own.
 */
export async function runSurfaceScenario(
  activate: (host: FakeMainHost['host']) => unknown,
  panelId: string,
  scenario: SurfaceCheckScenario,
  base: Pick<FakeMainHostOptions, 'manifest' | 'moduleId' | 'moduleRoot'>,
): Promise<PanelScenarioResult> {
  const fake = createFakeMainHost({
    ...base,
    ...(scenario.workspaces ? { workspaces: scenario.workspaces } : {}),
    ...(scenario.storage ? { storage: scenario.storage } : {}),
    ...(scenario.appState ? { appState: scenario.appState } : {}),
    ...(scenario.chatRuntimes ? { chatRuntimes: scenario.chatRuntimes } : {}),
  } as FakeMainHostOptions)
  await activate(fake.host)
  if (!fake.panels.registered().includes(panelId))
    throw new Error(
      `The worker registered no surface panel "${panelId}": define it with definePanel and hand it to host.registerPanels.`,
    )
  const view = await openSurface(fake, {
    panelId,
    ...(scenario.workspaceId === undefined ? {} : { workspaceId: scenario.workspaceId }),
    ...(scenario.args === undefined ? {} : { args: scenario.args }),
    ...(scenario.invoker ? { invoker: scenario.invoker } : {}),
    ...(scenario.locale ? { locale: scenario.locale } : {}),
    ...(scenario.timeZone ? { timeZone: scenario.timeZone } : {}),
  })
  const tree = view.tree()
  // A surface door's list is read too, so that a list that BuildDog would not draw fails the check.
  const list = view.nav()
  const result: PanelScenarioResult = {
    errors: view.errors.map((message) => ({ message })),
    warnings: [...view.warnings],
    refusals: [],
    summary: [
      ...(list ? [`The sidebar lists ${list.items.map((item) => item.label).join(', ') || 'no rows'}`] : []),
      ...summarizePanel(tree),
    ],
    tree,
  }
  await view.close()
  return result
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
      case 'Chart': {
        const records = Array.isArray(p.data) ? p.data.length : 0
        const series = Array.isArray(p.series) ? (p.series as Array<{ label?: unknown }>) : []
        lines.push(
          `${p.stacked === true ? 'stacked ' : ''}${String(p.kind ?? 'line')} chart "${String(p.label ?? '')}": ${series.map((each) => String(each.label ?? '')).join(', ')}; ${records} record${records === 1 ? '' : 's'}`,
        )
        break
      }
      case 'Stat':
        lines.push(
          `stat "${String(p.label ?? '')}": ${String(p.value ?? '')}${typeof p.unit === 'string' ? ` ${p.unit}` : ''}${p.change === undefined ? '' : `, change ${typeof p.change === 'number' && p.change > 0 ? '+' : ''}${String(p.change)}`}`,
        )
        break
      case 'Sparkline': {
        const values = Array.isArray(p.values) ? p.values.filter((value) => typeof value === 'number') : []
        lines.push(
          `sparkline "${String(p.label ?? '')}": ${values.length} value${values.length === 1 ? '' : 's'}${values.length > 0 ? `, last ${String(values.at(-1))}` : ''}`,
        )
        break
      }
      case 'Steps': {
        const steps = Array.isArray(p.steps) ? (p.steps as Array<{ label?: unknown; state?: unknown }>) : []
        lines.push(
          `steps "${String(p.label ?? '')}": ${steps.map((step) => `${String(step.label ?? '')} ${String(step.state ?? '')}`).join(', ') || 'none'}`,
        )
        break
      }
      case 'Timeline': {
        const items = Array.isArray(p.items) ? (p.items as Array<{ kind?: unknown; state?: unknown }>) : []
        const branches = items.filter((item) => item.kind === 'branch').length
        const parts = [
          `${items.length} item${items.length === 1 ? '' : 's'}`,
          ...(branches > 0 ? [`${branches} branch${branches === 1 ? '' : 'es'}`] : []),
          ...['running', 'failed', 'abandoned'].flatMap((state) => {
            const amount = items.filter((item) => item.state === state).length
            return amount > 0 ? [`${amount} ${state}`] : []
          }),
        ]
        lines.push(`timeline "${String(p.label ?? '')}": ${parts.join(', ')}`)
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

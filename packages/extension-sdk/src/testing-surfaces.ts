// A surface panel under test, in Node with no Studio window: a headless
// viewer that subscribes to the panel as a client of BuildDog does, runs the
// real surface reader on what the worker sends, and draws the reader's tree
// in the same test window as a components panel (testing-window.ts). A test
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
// Not built yet in the reader, and so not here: numbered edits. A viewer's
// action goes up without an edit number, and a board's move is drawn where
// the worker's data says, once the worker has answered.

import type { ComponentNode } from './components/tree.js'
import type { JsonValue } from './json-value.js'
import type { SurfaceDown, SurfaceUp } from './surfaces/envelope.js'
import { SURFACE_PANEL_LIMITS, type SurfaceInvoker, type SurfacePanelServer } from './surfaces/panel.js'
import {
  createFakeMainHost,
  DEFAULT_FAKE_CHAT_RUNTIMES,
  type FakeMainHost,
  type FakeMainHostOptions,
} from './testing.js'
import { summarizePanel, type PanelScenarioResult } from './testing-components.js'
import { createPanelWindow, type PanelControls } from './testing-window.js'
import type { ModuleChatRuntimeOption } from './conversation.js'

// ── The reader, as the viewer uses it ───────────────────────────────────────

/** An A2UI `action` message, as the reader sends it up. */
export type HeadlessSurfaceActionMessage = {
  version: '1.0'
  action: { name: string; surfaceId: string; context: unknown }
}

/** What the viewer uses of `@builddog/surface-reader`; test/surface-board.test.tsx holds it to the real one. */
export type HeadlessSurfaceReader = {
  apply(messages: unknown): { ok: true } | { ok: false; error: string }
  view(): { ok: true; tree: unknown; warnings: string[] } | { ok: false; error: string }
  dispatch(callback: string, args: readonly unknown[], options?: { edit?: number }): void
  read(path?: string): unknown
  dispose(): void
}

export type HeadlessSurfaceReaderModule = {
  createSurfaceReader(options: {
    onAction(message: HeadlessSurfaceActionMessage): void
    openUrl?(url: string): void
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
  readonly viewerId: string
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
  /** The value at a path of the viewer's copy of the surface's data: the shared model and its own `/view`. */
  read(path?: string): unknown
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
    workspaceId =
      options.workspaceId === undefined ? (source.services.workspaces.all()[0]?.id ?? null) : options.workspaceId
  } else {
    server = source.server
    // A server that cannot say when it has sent everything is given its flush interval.
    settlePanel = source.settled
      ? () => source.settled!()
      : () => new Promise((done) => setTimeout(done, SURFACE_PANEL_LIMITS.flushIntervalMs + 10))
    workspaceId = options.workspaceId ?? null
  }
  const { createSurfaceReader } = await loadReader()
  const viewerId = options.viewerId ?? `viewer-${(viewerCount += 1)}`
  const received: SurfaceDown[] = []
  const sent: SurfaceUp[] = []
  const refusals: SurfaceRefusal[] = []
  const errors: string[] = []
  const warnings = new Set<string>()
  const openedUrls: string[] = []
  const held: SurfaceDown[] = []
  const inFlight = new Set<Promise<unknown>>()
  let holding = false
  let closed = false
  let surfaceId = ''
  let revision = 0
  let appliedEdit = 0

  const reader = createSurfaceReader({
    locale: options.locale ?? 'en',
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    openUrl: (url) => openedUrls.push(url),
    onAction(message) {
      // The reader's numbered edits are not built yet: every action goes up without one.
      const up: SurfaceUp = { surface: surfaceId, revision, message: message as unknown as Record<string, unknown> }
      sent.push(up)
      const handled = server.receive(viewerId, up).catch((error: unknown) => {
        errors.push(`The panel failed on an action: ${error instanceof Error ? error.message : String(error)}`)
      })
      inFlight.add(handled)
      void handled.finally(() => inFlight.delete(handled))
    },
  })

  function redraw(): void {
    const view = reader.view()
    if (!view.ok) {
      errors.push(`BuildDog would not draw this surface: ${view.error}`)
      window.draw(null)
      return
    }
    for (const warning of view.warnings) warnings.add(warning)
    const tree = view.tree as { type: string; props: Record<string, unknown> } | null
    if (tree?.type === 'Unsupported') warnings.add(`unknown component ${String(tree.props.name)}`)
    window.draw(tree && tree.type !== 'Unsupported' ? (tree as ComponentNode) : null)
  }

  function deliver(down: SurfaceDown): void {
    surfaceId = down.surface
    revision = Math.max(revision, down.revision)
    appliedEdit = Math.max(appliedEdit, down.appliedEdit)
    if (down.refused !== undefined) refusals.push({ edit: down.appliedEdit, sentence: down.refused })
    if (down.message) {
      const applied = reader.apply(down.message)
      if (!applied.ok) errors.push(applied.error)
    }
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

  async function act(run: () => void): Promise<void> {
    if (closed) throw new Error('The viewer was closed.')
    run()
    await settled()
  }

  const window = createPanelWindow({
    dispatch(callback, args, edit) {
      reader.dispatch(callback, args, edit === undefined ? undefined : { edit })
      // What the reader wrote to its own copy is drawn at once, before the worker answers.
      redraw()
    },
    act,
    // The reader runs `openUrl` only from a press, so the gesture is the press itself.
    grantGesture: () => undefined,
    openUrl: (href) => openedUrls.push(href),
    chatRuntimes: structuredClone([...(options.chatRuntimes ?? DEFAULT_FAKE_CHAT_RUNTIMES)]),
  })

  await server.subscribe({
    id: viewerId,
    workspaceId,
    ...(options.args === undefined ? {} : { args: options.args }),
    invoker: options.invoker ?? { clientId: 'owner', grants: [] },
    send(down) {
      if (closed) return
      received.push(down)
      if (holding) held.push(down)
      else {
        deliver(down)
        redraw()
      }
    },
  })
  await settled()

  return {
    ...window.controls,
    viewerId,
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
    read: (path) => structuredClone(reader.read(path)),
    hold() {
      holding = true
    },
    async release() {
      holding = false
      for (const down of held.splice(0)) deliver(down)
      redraw()
      await settled()
    },
    open: (args) => act(() => void server.reopen(viewerId, args)),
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
  const result: PanelScenarioResult = {
    errors: view.errors.map((message) => ({ message })),
    warnings: [...view.warnings],
    refusals: [],
    summary: summarizePanel(tree),
    tree,
  }
  await view.close()
  return result
}

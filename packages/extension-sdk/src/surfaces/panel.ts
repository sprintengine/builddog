// A panel that the worker owns as an A2UI 1.0 surface: its layout, sent once
// to each viewer; one shared model for each workspace, whose changes go to
// every viewer as the smallest partial updates; a view model for each viewer
// under `/view`; and the named actions that viewers send back.
//
//   const board = definePanel({
//     id: 'board',
//     layout,
//     load: (workspaceId) => readBoard(workspaceId),
//     view: ({ args }) => (args === undefined ? {} : { open: args }),
//     actions: {
//       'task.move': ({ context, model, edit }) => { ... },
//     },
//   })
//   studio.registerPanels([board])
//   board.model('ws-1').update((data) => { data.count += 1 })
//   board.views('ws-1').write('/view/banner', 'Synced')
//
// The panel turns what the worker does into `SurfaceDown` messages and reads
// `SurfaceUp` messages: it does not know how they travel. The host carries
// them through the seam `SurfacePanelServer` (see the design contract,
// docs/design/extension-surfaces.md).
//
// Plain TypeScript with no dependencies but timers: it runs in the worker.

import { COMPONENT_CATALOG_ID, SURFACE_PROTOCOL_VERSION } from '../components/surface-catalog.js'
import type { SurfaceComponent } from '../components/types.js'
import { jsonValueProblem, type JsonValue } from '../json-value.js'
import type { ExtensionInvokerRequirement } from '../services.js'
import type { SurfaceDown, SurfaceMessage, SurfaceUp } from './envelope.js'
import { compileLayout, type SurfaceNode } from './layout.js'
import { fitsSurfaceLimits, kib, measureSurfaceValue } from './measure.js'
import {
  cloneJson,
  deepFreeze,
  diffModel,
  unholdableIn,
  pointerProblem,
  parsePointer,
  pointerOf,
  readPointer,
  writePointer,
  type JsonObject,
  type SurfacePatch,
} from './model.js'

// ── Limits ──────────────────────────────────────────────────────────────────

/**
 * What a panel's data may hold, and how often its changes go out.
 *
 * A viewer receives the shared model and its own view model in one
 * `createSurface` message, which the reader refuses past 512 KiB, 50,000
 * objects and 128 levels. So the shared model has 448 KiB and the view model
 * 32 KiB, measured as the reader measures, which leaves room for the
 * message around them. Changes to a shared model go out at most once every
 * 50 milliseconds for each panel and workspace: changes in between are sent
 * together, as the difference since the last that went out, in one envelope
 * to each viewer. The reader takes at most 256 messages in one envelope.
 */
/** What `definePanel` and the testing kit say of a layout that holds an `Image`. */
export const IMAGE_NOT_DRAWN =
  'An Image is not drawn yet: BuildDog shows an empty frame in its place. Leave it out until BuildDog draws images.'

export const SURFACE_PANEL_LIMITS = {
  maxSharedSize: 448 * 1024,
  maxViewSize: 32 * 1024,
  maxObjects: 40_000,
  maxDepth: 100,
  flushIntervalMs: 50,
  /** The most A2UI messages in one envelope, which the reader applies together or not at all. */
  maxMessages: 256,
  /**
   * How long an action's handler may take. Past it the action is refused, the
   * viewer's next action is handled, and an answer that the handler gives
   * later does nothing.
   */
  handlerDeadlineMs: 30_000,
} as const

/** The most component ids that a reader holds for one surface. */
const COMPONENT_LIMITS_IN_READER = 5000

// ── The seam that the host implements against ───────────────────────────────

/**
 * Who a viewer is and what they may do: the Studio client that draws the
 * panel and what it was granted, the same invoker that the host's gate
 * checks the worker's calls against while it handles the viewer's action.
 */
export type SurfaceInvoker = {
  /** `owner` for every client that holds the person's own grant, a browser tab included, else the client's own id. */
  clientId: string
  /** The paired device's name, when the client is one. */
  deviceName?: string
  /** What the client holds, in the Studio protocol's permission names. The person holds every one. */
  grants: readonly ExtensionInvokerRequirement[]
}

/** One viewer of a panel, as the host hands it over when the viewer subscribes. */
export type SurfaceViewer = {
  /** The host's id for this subscription, unique while it lasts. */
  id: string
  /** The workspace whose pane draws the panel; null for none. */
  workspaceId: string | null
  /** The agent of that workspace whose chat was in front when the viewer opened the panel; absent when none was. */
  agentId?: string
  /** What `openPanel` handed the panel, when it opened it. */
  args?: JsonValue
  invoker: SurfaceInvoker
  /** Carries one message to this viewer, in order. */
  send(down: SurfaceDown): void
  /**
   * The panel ends this subscription: the host subscribes the viewer again
   * under a new id, which sends a fresh snapshot. The panel never sends a
   * second snapshot to one subscription, since an action that was queued or
   * on its way before it would be answered under the reader's new count. It
   * closes a viewer whose `send` threw, and one whose reader a new layout
   * would take past the 5,000 component ids that a reader holds. Nothing
   * from the old subscription is handled or answered after it.
   */
  close(): void
}

/**
 * What a panel hands the host (`MainHost.registerPanels`): the host calls it
 * for each viewer that subscribes, each action that comes up, and each
 * viewer that goes. Every message down goes to one viewer, since each carries
 * that viewer's own edit number; the host may carry identical messages to
 * several viewers together.
 */
export type SurfacePanelServer = {
  /** The panel's id in extension.json. */
  readonly id: string
  /**
   * A viewer subscribes: it is sent the surface (`createSurface`, then its
   * layout). Rejects with a sentence. An unsubscribe while the model loads
   * cancels it, and a viewer counts as subscribed only once its snapshot was
   * sent.
   */
  subscribe(viewer: SurfaceViewer): Promise<void>
  /** `openPanel` named a panel that this viewer already shows: its view model starts again from `args`. */
  reopen(viewerId: string, args: JsonValue | undefined): Promise<void>
  /**
   * One message from a viewer, with the invoker that sent it: the client and
   * what it holds now, which the host reads for each action rather than once
   * at the subscribe, so that a grant taken back counts at once. The check of
   * `extension:operate` and the handler's `viewer.invoker` use this invoker.
   * Resolves once the panel has handled it; a viewer's actions are handled in
   * order.
   */
  receive(viewerId: string, up: SurfaceUp, invoker: SurfaceInvoker): Promise<void>
  /** The viewer went: nothing more is sent to it. */
  unsubscribe(viewerId: string): void
}

// ── What an author writes ───────────────────────────────────────────────────

/** What a panel is opened with, for its view model. */
export type SurfaceOpening = {
  workspaceId: string | null
  /**
   * The agent of that workspace whose chat was in front when the viewer opened
   * the panel, since a workspace may hold several. It stays the same while the
   * panel is open, whichever chat the person looks at next. Absent when no
   * chat was in front, and from an app that is too old to say.
   */
  agentId?: string
  /** What `openPanel` handed it, if it was opened that way. */
  args?: JsonValue
  invoker: SurfaceInvoker
}

/** A viewer of a panel, as `viewers()` lists it and `leave` is handed it. */
export type SurfacePanelViewer = {
  /** The host's id for it, which `panel.view(id)` takes. */
  id: string
  workspaceId: string | null
  /** The agent whose chat was in front when the viewer opened the panel, as `view` was told it. */
  agentId?: string
  invoker: SurfaceInvoker
}

/** A panel's shared model in one workspace: what every viewer of it sees. */
export type SurfaceModel<M extends JsonObject = JsonObject> = {
  readonly workspaceId: string | null
  /** The revision of the model; it grows with each change that goes out. */
  readonly revision: number
  /** The whole model, frozen. */
  read(): Readonly<M>
  /** The value at a JSON Pointer, frozen, or undefined. */
  read(path: string): JsonValue | undefined
  /**
   * Loads the model with the panel's `load` if it has not run yet, and
   * resolves once it has. A panel with a `load` refuses a write until then,
   * so a worker that writes outside an action awaits this first. An action's
   * handler need not: its model is loaded before the first viewer subscribes.
   */
  ready(): Promise<void>
  /** Write the value at a JSON Pointer. */
  write(path: string, value: JsonValue): void
  /** Remove the key at a JSON Pointer. A list's item is not removed by its path: write the list again. */
  remove(path: string): void
  /** Replace the whole model. Only what differs goes out. */
  replace(value: M): void
  /** Change a copy of the model and keep it: `recipe` changes its argument, or answers the model that replaces it. */
  update(recipe: (draft: M) => M | void): void
}

/**
 * A viewer's own data under `/view`, as the worker writes it: which drawer is
 * open, what it shows. A write replaces what the viewer had at that path,
 * including what the person typed there, so a draft lives at a path that the
 * worker does not write.
 */
export type SurfaceViewWriter = {
  /** Write the value at a path under `/view`. */
  write(path: string, value: JsonValue): void
  /** Remove the key at a path under `/view`. */
  remove(path: string): void
}

/**
 * The viewer's numbered action, which the worker answers: applied, or refused
 * with a sentence. Every action is numbered. One that changed something
 * locally (a card moved on a board) is drawn ahead of the model until it is
 * answered; for any other, a refusal's sentence is shown.
 */
export type SurfaceEdit = {
  /** The viewer's number for it. */
  readonly number: number
  /**
   * The action is done: a change that the viewer drew ahead is in the shared
   * model now. Returning from the handler applies it too.
   */
  apply(): void
  /** The action is refused: the viewer drops a change that it drew ahead, and shows the sentence. */
  refuse(sentence: string): void
}

/** What an action's handler is handed. */
export type SurfaceActionEvent<M extends JsonObject = JsonObject> = {
  /** The action's name. */
  name: string
  /** Its context, resolved against the viewer's data where it was pressed. What a control reports is `$event`. */
  context: Readonly<Record<string, JsonValue>>
  /** The component that sent it. */
  source: string
  /** The revision of the shared model that the viewer had drawn. */
  revision: number
  workspaceId: string | null
  /** The viewer that sent it, and who they are. */
  viewer: { id: string; invoker: SurfaceInvoker }
  /** The shared model of the panel in the viewer's workspace. */
  model: SurfaceModel<M>
  /** The viewer's own data. */
  view: SurfaceViewWriter
  /** How the worker answers the action: returning applies it, `edit.refuse` refuses it with a sentence. */
  edit: SurfaceEdit
}

export type SurfaceActionHandler<M extends JsonObject = JsonObject> = (
  event: SurfaceActionEvent<M>,
) => void | Promise<void>

/** The shared model as an action that changes only the viewer's own view reads it: it cannot write it. */
export type SurfaceModelReader<M extends JsonObject = JsonObject> = Pick<
  SurfaceModel<M>,
  'workspaceId' | 'revision' | 'read'
>

/** What the handler of an action that changes only the viewer's own view is handed. */
export type SurfaceViewActionEvent<M extends JsonObject = JsonObject> = Omit<SurfaceActionEvent<M>, 'model'> & {
  /** The shared model of the panel in the viewer's workspace, which this action may read but not change. */
  model: SurfaceModelReader<M>
}

export type SurfaceViewActionHandler<M extends JsonObject = JsonObject> = (
  event: SurfaceViewActionEvent<M>,
) => void | Promise<void>

/** A panel as the worker defines it. */
export type SurfacePanelDefinition<M extends JsonObject = JsonObject, V extends JsonObject = JsonObject> = {
  /** The panel's id in extension.json, whose `ui` is `surface`. */
  id: string
  /** What the panel draws, made with the builders or JSX. Checked against the catalogue here. */
  layout: SurfaceNode
  /**
   * The shared model of a workspace, read when the first viewer of it
   * subscribes, or when the worker awaits `model(workspaceId).ready()`.
   * Without it, a model starts empty.
   */
  load?(workspaceId: string | null): M | Promise<M>
  /** A viewer's own data, made when it subscribes: what it was opened with arrives here. Without it, `{}`. */
  view?(opening: SurfaceOpening): V
  /**
   * A viewer went: it closed the panel, or its connection ended. Called once
   * for each viewer that `viewers()` listed, after it left that list, so that
   * the worker can stop what it did for them alone. A viewer whose connection
   * comes back is a new one, with a new id. What it throws goes to the log.
   */
  leave?(viewer: SurfacePanelViewer): void | Promise<void>
  /** The handlers of the actions that the layout names, by name. */
  actions?: Readonly<Record<string, SurfaceActionHandler<M>>>
  /**
   * The handlers of actions that change only the viewer's own view, such as
   * which tab it shows or what it filters by, by name. A viewer that may only
   * look runs them too. Their model can be read but not written, and while
   * one runs for a viewer that may only look, every write to that
   * workspace's shared model is refused, from anywhere in the worker. What
   * the handler calls in BuildDog is checked against what that viewer holds.
   * A name is in `actions` or here, never both.
   */
  viewActions?: Readonly<Record<string, SurfaceViewActionHandler<M>>>
}

/** A panel that the worker owns: what it registers with `studio.registerPanels`, and how it changes the panel's data. */
export type SurfacePanel<M extends JsonObject = JsonObject> = {
  readonly id: string
  /** What the host drives. */
  readonly server: SurfacePanelServer
  /** The shared model of the panel in a workspace (null for a panel open in none). */
  model(workspaceId: string | null): SurfaceModel<M>
  /** Send a new layout to every viewer. Components whose id is unchanged are replaced in place. */
  setLayout(layout: SurfaceNode): void
  /** One viewer's own data, by the id that the host gave it; `viewers()` lists them. */
  view(viewerId: string): SurfaceViewWriter
  /** The own data of every viewer of the panel in a workspace (null for none), each written alike. */
  views(workspaceId: string | null): SurfaceViewWriter
  /** The viewers subscribed now, in a workspace or in all of them. */
  viewers(workspaceId?: string | null): readonly SurfacePanelViewer[]
  /** Resolves once every change made so far has gone out and every action received has been handled. */
  settled(): Promise<void>
  /**
   * Drop the shared model of a workspace that nobody views, such as one that
   * was removed. Its next viewer, or `model(workspaceId)`, starts from `load`
   * again. Answers false, and keeps it, while a viewer views it or is
   * subscribing. A model is never dropped by itself.
   */
  forget(workspaceId: string | null): boolean
}

// ── The panel ───────────────────────────────────────────────────────────────

/** The id a surface has: one for each panel and workspace. */
function surfaceIdOf(panelId: string, workspaceId: string | null): string {
  return workspaceId === null ? panelId : `${panelId}@${workspaceId}`
}

type Outgoing = { kind: 'patch'; patch: SurfacePatch } | { kind: 'answer'; edit: number; refused?: string }

type Viewer = {
  info: SurfaceViewer
  room: Room
  /** The view model as the worker knows it: what it set at the start and wrote since. */
  view: JsonObject
  /** The newest edit number this viewer has sent. */
  lastEdit: number
  /** The newest edit answered in a message that went out. */
  sentAnswer: number
  outbox: Outgoing[]
  /**
   * The component ids that this viewer's reader holds: every one sent since
   * its last snapshot, the ones no longer drawn included. A reader holds at
   * most 5,000.
   */
  componentIds: Set<string>
  /**
   * The keys of `/view` that this viewer's reader holds from the worker. A
   * whole write of `/view` is taken key by key, so a key that the new view
   * lacks is removed on its own first. The keys that the viewer set itself
   * and the worker never held are not in it, and they stay.
   */
  heldKeys: Set<string>
  /** The viewer's actions, one after another. */
  queue: Promise<void>
  gone: boolean
}

type Room = {
  workspaceId: string | null
  surfaceId: string
  /** The model now. */
  current: JsonObject
  /** The model as the viewers last received it. */
  sent: JsonObject
  revision: number
  /** Whether the model was loaded, or the panel has no `load`. Until then it refuses a write. */
  loaded: boolean
  /** Set by `forget`: the handle that an author kept no longer writes. */
  forgotten: boolean
  loading: Promise<void> | null
  viewers: Map<string, Viewer>
  timer: ReturnType<typeof setTimeout> | null
  /** Settles what waits on the scheduled flush. */
  release: (() => void) | null
  lastFlush: number
  handle: SurfaceModel
  /** How many view actions run now for viewers that may only look. While any does, the model refuses a write. */
  lookers: number
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Throws when `value`, which a write hands over at `keys`, cannot go into a
 * panel's data. Only the written value is walked, not the model around it.
 */
function checkWritten(value: unknown, what: string, keys: readonly string[] = []): void {
  const problem = jsonValueProblem(value, keys.length === 0 ? what : `${what} at ${pointerOf(keys).slice(0, 80)}`)
  if (problem) throw new Error(`${problem}.`)
  const unholdable = unholdableIn(value as JsonValue, what, keys)
  if (unholdable) throw new Error(unholdable)
}

/** Why a model or a view, once written, is too large, or null. The whole of it is measured once for each write. */
function sizeProblem(value: JsonValue, what: string, maxSize: number): string | null {
  const measured = measureSurfaceValue(value, {
    maxSize,
    maxObjects: SURFACE_PANEL_LIMITS.maxObjects,
    maxDepth: SURFACE_PANEL_LIMITS.maxDepth,
  })
  if (
    !fitsSurfaceLimits(measured, {
      maxSize,
      maxObjects: SURFACE_PANEL_LIMITS.maxObjects,
      maxDepth: SURFACE_PANEL_LIMITS.maxDepth,
    })
  )
    return `${what} is larger than a panel's data may be: at most ${kib(maxSize)}, ${SURFACE_PANEL_LIMITS.maxObjects} objects and lists, and ${SURFACE_PANEL_LIMITS.maxDepth} levels deep. Keep a list short and say how many it leaves out.`
  return null
}

/** Define a panel that the worker owns. Its layout is checked here, and an error names the component. */
export function definePanel<M extends JsonObject = JsonObject, V extends JsonObject = JsonObject>(
  definition: SurfacePanelDefinition<M, V>,
): SurfacePanel<M> {
  const panelId = definition.id
  if (typeof panelId !== 'string' || panelId.length === 0)
    throw new TypeError('A panel needs the id that extension.json gives it.')
  for (const [name, handler] of [
    ...Object.entries(definition.actions ?? {}),
    ...Object.entries(definition.viewActions ?? {}),
  ])
    if (typeof handler !== 'function') throw new TypeError(`The action "${name}" of panel "${panelId}" has no handler.`)
  for (const name of Object.keys(definition.viewActions ?? {}))
    if (definition.actions && Object.hasOwn(definition.actions, name))
      throw new Error(
        `The action "${name}" of panel "${panelId}" is in both actions and viewActions: keep it in one, so that it is clear whether a viewer that may only look can run it.`,
      )
  /** The handler of an action, and whether it changes only the viewer's own view. */
  const handlerOf = (
    name: string,
  ): { run: SurfaceActionHandler<M> | SurfaceViewActionHandler<M>; viewOnly: boolean } | undefined => {
    if (definition.viewActions && Object.hasOwn(definition.viewActions, name))
      return { run: definition.viewActions[name]!, viewOnly: true }
    if (definition.actions && Object.hasOwn(definition.actions, name))
      return { run: definition.actions[name]!, viewOnly: false }
    return undefined
  }
  let warnedImage = false
  /** A layout whose every action has a handler, compiled. */
  const compiled = (layout: SurfaceNode): readonly SurfaceComponent[] => {
    const made = compileLayout(layout)
    // Said once for each panel, when a layout first holds one.
    if (!warnedImage && made.components.some((component) => component.component === 'Image')) {
      warnedImage = true
      console.warn(`[panel ${panelId}] ${IMAGE_NOT_DRAWN}`)
    }
    for (const [name, source] of made.events)
      if (!handlerOf(name))
        throw new Error(
          `The ${source} of panel "${panelId}" sends the action "${name}", which has no handler in actions or viewActions: add one, so that a press is not refused.`,
        )
    return made.components
  }
  let components: readonly SurfaceComponent[] = compiled(definition.layout)
  const rooms = new Map<string, Room>()
  const viewers = new Map<string, Viewer>()
  /** The viewers whose subscribe waits on the model's load. An unsubscribe meanwhile cancels it. */
  const joining = new Map<string, { cancelled: boolean; room: Room }>()
  const busy = new Set<Promise<unknown>>()
  const track = <T>(promise: Promise<T>): Promise<T> => {
    busy.add(promise)
    void promise.finally(() => busy.delete(promise)).catch(() => undefined)
    return promise
  }

  const keyOf = (workspaceId: string | null) => (workspaceId === null ? '' : `ws:${workspaceId}`)

  function roomFor(workspaceId: string | null): Room {
    const key = keyOf(workspaceId)
    let room = rooms.get(key)
    if (room) return room
    const made: Room = {
      workspaceId,
      surfaceId: surfaceIdOf(panelId, workspaceId),
      current: {},
      sent: {},
      revision: 0,
      loaded: !definition.load,
      forgotten: false,
      loading: null,
      viewers: new Map(),
      timer: null,
      release: null,
      lastFlush: 0,
      handle: null as unknown as SurfaceModel,
      lookers: 0,
    }
    made.handle = modelHandle(made)
    rooms.set(key, made)
    room = made
    return room
  }

  const modelName = `The model of panel "${panelId}"`
  const viewName = `The view of panel "${panelId}"`

  /** A whole model, from `replace`, `update` or `load`, checked through. */
  function checkWhole(value: unknown, what: string): JsonObject {
    if (!isObject(value)) throw new TypeError(`${what}: a panel's model is an object.`)
    if (Object.hasOwn(value, 'view'))
      throw new Error(
        `${what}: the key "view" of a panel's data is each viewer's own; the shared model cannot hold it.`,
      )
    checkWritten(value, modelName)
    return value
  }

  /** Keeps a model whose written part was checked, once its size is. */
  function keep(room: Room, next: JsonObject): void {
    const problem = sizeProblem(next, modelName, SURFACE_PANEL_LIMITS.maxSharedSize)
    if (problem) throw new Error(problem)
    room.current = deepFreeze(next)
    schedule(room)
  }

  /** Null on the wire removes a key, so a panel's data never holds it: removing is said with `remove`. */
  function refuseNull(value: unknown, path: string): void {
    if (value === null)
      throw new TypeError(
        `${path} cannot be written as null, which removes a key on the way to a viewer: use remove("${path}").`,
      )
  }

  /** A pointer into the shared model, which never names `/view`. */
  function sharedKeys(path: string): string[] {
    const keys = parsePointer(path)
    if (!keys) throw new Error(`"${path}" is not a JSON Pointer: it starts with "/".`)
    const problem = pointerProblem(keys, path)
    if (problem) throw new Error(problem)
    if (keys[0] === 'view')
      throw new Error('"/view" is each viewer\'s own data: write it with the view of an action, or panel.view.')
    return keys
  }

  function modelHandle(room: Room): SurfaceModel {
    const read = ((path?: string) => {
      if (path === undefined) return room.current
      const keys = parsePointer(path)
      if (!keys) throw new Error(`"${path}" is not a JSON Pointer: it starts with "/".`)
      return readPointer(room.current, keys)
    }) as SurfaceModel['read']
    // A write before the load would be lost to it, or would pass for the loaded model.
    const loaded = (what: string) => {
      if (room.forgotten)
        throw new Error(
          `${what}: the model of panel "${panelId}" in this workspace was forgotten. Take model(workspaceId) again.`,
        )
      if (!room.loaded)
        throw new Error(
          `${what}: the model of panel "${panelId}" has not loaded yet. Await model(workspaceId).ready() before writing it outside an action.`,
        )
      // The worker cannot tell which of its writes a view action set off, so it refuses them all while one runs.
      if (room.lookers > 0)
        throw new Error(
          `${what}: a view action runs for a viewer who may only look, so the model of panel "${panelId}" in this workspace cannot change until it is done.`,
        )
    }
    return {
      workspaceId: room.workspaceId,
      get revision() {
        return room.revision
      },
      read,
      ready: () => track(loadRoom(room)),
      write(path, value) {
        loaded(`write ${path}`)
        refuseNull(value, path)
        const keys = sharedKeys(path)
        checkWritten(value, modelName, keys)
        keep(room, writePointer(room.current, keys, cloneJson(value)))
      },
      remove(path) {
        loaded(`remove ${path}`)
        keep(room, writePointer(room.current, sharedKeys(path), undefined))
      },
      replace(value) {
        loaded('replace')
        keep(room, cloneJson(checkWhole(value, 'replace')))
      },
      update(recipe) {
        loaded('update')
        const draft = cloneJson(room.current)
        const answered = recipe(draft)
        // What the recipe answers may be shared with the worker's own state, so the model keeps a copy.
        keep(room, answered === undefined ? checkWhole(draft, 'update') : cloneJson(checkWhole(answered, 'update')))
      },
    }
  }

  function schedule(room: Room): void {
    if (room.timer || room.viewers.size === 0) {
      // A model that nobody views goes out whole to its first viewer.
      if (room.viewers.size === 0) room.sent = room.current
      return
    }
    const wait = Math.max(0, room.lastFlush + SURFACE_PANEL_LIMITS.flushIntervalMs - Date.now())
    void track(new Promise<void>((resolve) => (room.release = resolve)))
    room.timer = setTimeout(() => flush(room), wait)
  }

  /** One envelope to a viewer: its messages, applied together, and the answer to its actions so far. */
  function down(
    room: Room,
    viewer: Viewer,
    messages: SurfaceMessage[] = [],
    extra: Partial<SurfaceDown> = {},
  ): SurfaceDown {
    return {
      surface: room.surfaceId,
      revision: room.revision,
      appliedEdit: viewer.sentAnswer,
      ...(messages.length > 0 ? { messages } : {}),
      ...extra,
    }
  }

  const update = (room: Room, patch: SurfacePatch): SurfaceMessage => ({
    version: SURFACE_PROTOCOL_VERSION,
    updateDataModel: { surfaceId: room.surfaceId, path: patch.path, value: patch.value },
  })

  /**
   * Send what changed since the last flush to every viewer, one envelope each:
   * the shared model's updates, then that viewer's view writes, answered up
   * to its newest action. A refusal ends the envelope before it and goes on
   * its own, so the answers stay in order and an applied action's data never
   * arrives after its answer. The revision grows by one for a flush that
   * changes the shared model.
   */
  function flush(room: Room): void {
    if (room.timer) {
      clearTimeout(room.timer)
      room.timer = null
    }
    const release = room.release
    room.release = null
    room.lastFlush = Date.now()
    let patches = diffModel(room.sent, room.current)
    room.sent = room.current
    if (patches.length > 0) room.revision += 1
    // Past the cap of one envelope, the whole model goes as one update, which leaves each viewer's view alone.
    if (patches.length >= SURFACE_PANEL_LIMITS.maxMessages) patches = [{ path: '/', value: room.current }]
    try {
      for (const viewer of [...room.viewers.values()]) sendFlush(room, viewer, patches)
    } finally {
      release?.()
    }
  }

  /** A viewer's part of a flush. A viewer whose connection throws is gone, and the others still get theirs. */
  function sendFlush(room: Room, viewer: Viewer, patches: SurfacePatch[]): void {
    const out: SurfaceDown[] = []
    let messages = patches.map((patch) => update(room, patch))
    let viewWrites: SurfacePatch[] = []
    let answered = viewer.sentAnswer
    const close = () => {
      // Too many view writes go as one write of the view that the worker holds for this viewer.
      if (messages.length + viewWrites.length > SURFACE_PANEL_LIMITS.maxMessages)
        viewWrites = [{ path: '/view', value: viewer.view }]
      messages.push(...viewWrites.flatMap((patch) => viewPatches(viewer, patch)).map((patch) => update(room, patch)))
      // The removals before a whole view can still pass the cap: then the
      // messages go in several envelopes, and only the last carries the answer.
      while (messages.length > SURFACE_PANEL_LIMITS.maxMessages)
        out.push(down(room, viewer, messages.splice(0, SURFACE_PANEL_LIMITS.maxMessages)))
      if (messages.length > 0 || answered !== viewer.sentAnswer) {
        viewer.sentAnswer = answered
        out.push(down(room, viewer, messages))
      }
      messages = []
      viewWrites = []
    }
    for (const entry of viewer.outbox) {
      if (entry.kind === 'patch') viewWrites.push(entry.patch)
      else if (entry.refused === undefined) answered = entry.edit
      else {
        close()
        answered = entry.edit
        viewer.sentAnswer = entry.edit
        out.push(down(room, viewer, [], { refused: entry.refused }))
      }
    }
    close()
    viewer.outbox = []
    deliver(viewer, out)
  }

  /**
   * A view write as it goes to the reader. Before a whole write of `/view`,
   * each key that the worker held for this viewer and the new view lacks is
   * removed on its own, since the reader takes a whole write key by key.
   */
  function viewPatches(viewer: Viewer, patch: SurfacePatch): SurfacePatch[] {
    const keys = parsePointer(patch.path)!.slice(1)
    if (keys.length > 0) {
      if (keys.length === 1 && patch.value === null) viewer.heldKeys.delete(keys[0]!)
      else viewer.heldKeys.add(keys[0]!)
      return [patch]
    }
    const next = patch.value as JsonObject
    const removed = [...viewer.heldKeys].filter((key) => !Object.hasOwn(next, key))
    viewer.heldKeys = new Set(Object.keys(next))
    return [...removed.map((key) => ({ path: pointerOf(['view', key]), value: null })), patch]
  }

  /** Sends envelopes to one viewer, in order. One that throws ends that viewer's subscription, and the rest are not sent. */
  function deliver(viewer: Viewer, envelopes: readonly SurfaceDown[]): boolean {
    try {
      for (const each of envelopes) viewer.info.send(each)
      return true
    } catch (error) {
      console.error(`[panel ${panelId}] the connection to viewer "${viewer.info.id}" failed, so it was closed:`, error)
      close(viewer)
      return false
    }
  }

  /** The panel ends a subscription, and the host subscribes the viewer again under a new id. */
  function close(viewer: Viewer): void {
    if (viewer.gone) return
    drop(viewer)
    try {
      viewer.info.close()
    } catch (error) {
      console.error(`[panel ${panelId}] closing viewer "${viewer.info.id}" failed:`, error)
    }
  }

  /** A viewer goes: nothing more is sent to it, and its actions are no longer answered. */
  function drop(viewer: Viewer): void {
    viewer.gone = true
    viewer.outbox = []
    if (viewers.get(viewer.info.id) === viewer) viewers.delete(viewer.info.id)
    if (viewer.room.viewers.get(viewer.info.id) === viewer) viewer.room.viewers.delete(viewer.info.id)
    // After what is running now, which may be a flush to the other viewers or an action of theirs.
    const { leave } = definition
    if (!leave) return
    void track(
      Promise.resolve()
        .then(() => leave.call(definition, listed(viewer)))
        .catch((error: unknown) => console.error(`[panel ${panelId}] leave failed:`, error)),
    )
  }

  const agentOf = ({ agentId }: SurfaceViewer): { agentId?: string } => (agentId === undefined ? {} : { agentId })

  const listed = ({ info, room }: Viewer): SurfacePanelViewer => ({
    id: info.id,
    workspaceId: room.workspaceId,
    ...agentOf(info),
    invoker: info.invoker,
  })

  function viewOf(opening: SurfaceOpening): JsonObject {
    const made = definition.view ? definition.view(opening) : {}
    if (!isObject(made)) throw new TypeError(`${viewName} is an object.`)
    checkWritten(made, viewName)
    const problem = sizeProblem(made, viewName, SURFACE_PANEL_LIMITS.maxViewSize)
    if (problem) throw new Error(problem)
    return cloneJson(made)
  }

  /**
   * The snapshot: an envelope with the surface, its data and this viewer's
   * view, then one with the layout. An envelope holds at most one
   * `createSurface` or `updateComponents`. A subscription gets one snapshot,
   * when it starts, and never a second.
   */
  function snapshot(room: Room, viewer: Viewer): SurfaceDown[] {
    return [
      down(room, viewer, [
        {
          version: SURFACE_PROTOCOL_VERSION,
          createSurface: {
            surfaceId: room.surfaceId,
            catalogId: COMPONENT_CATALOG_ID,
            dataModel: { ...room.current, view: viewer.view },
          },
        },
      ]),
      down(room, viewer, [
        { version: SURFACE_PROTOCOL_VERSION, updateComponents: { surfaceId: room.surfaceId, components } },
      ]),
    ]
  }

  /** Writes the views of the viewers that `targets` names when it is called: all of them, or none if one would break a limit. */
  function viewWriter(targets: () => Viewer[]): SurfaceViewWriter {
    const write = (path: string, value: JsonValue | undefined) => {
      const keys = parsePointer(path)
      if (!keys || keys[0] !== 'view') throw new Error(`"${path}" is not under "/view", the viewer's own data.`)
      const problem = pointerProblem(keys, path)
      if (problem) throw new Error(problem)
      if (value !== undefined) refuseNull(value, path)
      const inside = keys.slice(1)
      if (inside.length === 0 && !isObject(value)) throw new TypeError('"/view" is an object.')
      if (value !== undefined) checkWritten(value, viewName, inside)
      const given = value === undefined ? undefined : cloneJson(value)
      const written = targets().map((viewer) => {
        const next = inside.length === 0 ? cloneJson(given as JsonObject) : writePointer(viewer.view, inside, given)
        const problem = sizeProblem(next, viewName, SURFACE_PANEL_LIMITS.maxViewSize)
        if (problem) throw new Error(problem)
        return { viewer, next }
      })
      for (const { viewer, next } of written) {
        viewer.view = next
        if (viewer.gone) continue
        viewer.outbox.push({ kind: 'patch', patch: { path: pointerOf(keys), value: given ?? null } })
        schedule(viewer.room)
      }
    }
    return { write: (path, value) => write(path, value), remove: (path) => write(path, undefined) }
  }

  /** What an action that came up says, once its shape is checked, or null when it cannot be read. */
  function readUp(
    up: unknown,
    surfaceId: string,
    invoker: unknown,
  ): { name: string; context: Record<string, JsonValue>; source: string; revision: number } | null {
    if (!isObject(up) || up.surface !== surfaceId) return null
    const revision = up.revision
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null
    if (!isObject(up.message) || !isObject(up.message.action)) return null
    const action = up.message.action
    if (typeof action.name !== 'string') return null
    const context = action.context ?? {}
    if (!isObject(context) || jsonValueProblem(context) !== null) return null
    if (!isObject(invoker as JsonValue) || typeof (invoker as SurfaceInvoker).clientId !== 'string') return null
    if (!Array.isArray((invoker as SurfaceInvoker).grants)) return null
    const source = typeof action.sourceComponentId === 'string' ? action.sourceComponentId : ''
    return { name: action.name, context, source, revision }
  }

  async function handle(viewer: Viewer, up: SurfaceUp, invoker: SurfaceInvoker): Promise<void> {
    // An action that waited in the queue of a subscription that has ended is neither handled nor answered.
    if (viewer.gone) return
    const room = viewer.room
    const edit: unknown = isObject(up as unknown as JsonValue) ? up.edit : undefined
    // Every action is numbered, and the numbers grow. One that is not newer is a replay, and one without a number
    // cannot be answered: neither is handled.
    if (typeof edit !== 'number' || !Number.isSafeInteger(edit) || edit <= viewer.lastEdit) {
      console.warn(`[panel ${panelId}] an action without a new number was ignored`)
      return
    }
    viewer.lastEdit = edit
    const answer = (refused?: string) => {
      if (viewer.gone) return
      viewer.outbox.push({ kind: 'answer', edit, ...(refused === undefined ? {} : { refused }) })
      schedule(room)
    }
    let read: ReturnType<typeof readUp>
    try {
      read = readUp(up, room.surfaceId, invoker)
    } catch (error) {
      console.warn(`[panel ${panelId}] an action could not be read:`, error)
      read = null
    }
    if (!read) {
      answer('BuildDog could not read this change.')
      return
    }
    const name = read.name
    const handler = handlerOf(name)
    // A surface door's row, pressed: the viewer has already written its choice at `/view/nav/selected`, which a
    // layout may follow by itself, so a door that does not handle `nav.select` takes it as done.
    if (!handler && name === 'nav.select') {
      answer()
      return
    }
    const looking = invoker.clientId !== 'owner' && !invoker.grants.includes('extension:operate')
    if (looking && !handler?.viewOnly) {
      answer(`${invoker.deviceName ?? 'This device'} may look at this panel but not change it.`)
      return
    }
    if (!handler) {
      console.warn(`[panel ${panelId}] no handler for the action "${name}"`)
      answer('This panel cannot do that.')
      return
    }
    const shared = room.handle
    // A view action reads the model through a handle that has no way to write it.
    const model: SurfaceModelReader = handler.viewOnly
      ? {
          workspaceId: shared.workspaceId,
          get revision() {
            return shared.revision
          },
          read: shared.read,
        }
      : shared
    let answered = false
    const event: SurfaceActionEvent | SurfaceViewActionEvent = {
      name,
      context: deepFreeze(cloneJson(read.context)),
      source: read.source,
      revision: read.revision,
      workspaceId: room.workspaceId,
      viewer: { id: viewer.info.id, invoker },
      model: model as SurfaceModel,
      view: viewWriter(() => [viewer]),
      edit: {
        number: edit,
        apply() {
          if (answered) return
          answered = true
          answer()
        },
        refuse(sentence: string) {
          if (answered) return
          if (typeof sentence !== 'string' || sentence.trim().length === 0)
            throw new TypeError('An action is refused with a sentence for the person.')
          answered = true
          answer(sentence.slice(0, 1024))
        },
      },
    }
    let deadline: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => {
      deadline = setTimeout(() => resolve('late'), SURFACE_PANEL_LIMITS.handlerDeadlineMs)
    })
    // The model is held for as long as the handler runs, past the deadline too, since what it does late is still
    // the viewer's doing.
    const holds = handler.viewOnly && looking
    if (holds) room.lookers += 1
    const running = (async () => handler.run(event as SurfaceActionEvent<never>))()
    if (holds)
      void running
        .finally(() => {
          room.lookers -= 1
        })
        .catch(() => undefined)
    try {
      if ((await Promise.race([running, late])) === 'late') {
        console.error(
          `[panel ${panelId}] the action "${name}" took longer than ${SURFACE_PANEL_LIMITS.handlerDeadlineMs / 1000} seconds`,
        )
        // What the handler does later is its own: it is not waited on, and it can no longer answer.
        running.catch((error: unknown) => console.error(`[panel ${panelId}] the action "${name}" failed late:`, error))
        if (!answered) {
          answered = true
          answer('The extension took too long to do this.')
        }
        return
      }
      if (!answered) {
        answered = true
        answer()
      }
    } catch (error) {
      console.error(`[panel ${panelId}] the action "${name}" failed:`, error)
      if (!answered) {
        answered = true
        answer('The extension could not do this.')
      }
    } finally {
      clearTimeout(deadline)
    }
  }

  async function loadRoom(room: Room): Promise<void> {
    if (room.loaded) return
    room.loading ??= (async () => {
      const loaded = await definition.load!(room.workspaceId)
      keep(room, cloneJson(checkWhole(loaded, 'load')))
      room.loaded = true
    })().finally(() => {
      room.loading = null
    })
    await room.loading
  }

  const server: SurfacePanelServer = {
    id: panelId,
    async subscribe(info) {
      if (viewers.has(info.id) || joining.has(info.id))
        throw new Error(`The viewer "${info.id}" already views panel "${panelId}".`)
      const room = roomFor(info.workspaceId)
      const ticket = { cancelled: false, room }
      joining.set(info.id, ticket)
      try {
        await track(loadRoom(room))
      } finally {
        if (joining.get(info.id) === ticket) joining.delete(info.id)
      }
      if (ticket.cancelled) return
      // What changed before this viewer came goes out to the others first, so that it starts from the same model.
      if (room.viewers.size > 0) flush(room)
      else room.sent = room.current
      const viewer: Viewer = {
        info,
        room,
        view: viewOf({
          workspaceId: info.workspaceId,
          ...agentOf(info),
          ...(info.args === undefined ? {} : { args: info.args }),
          invoker: info.invoker,
        }),
        lastEdit: 0,
        sentAnswer: 0,
        outbox: [],
        componentIds: new Set(components.map((each) => each.id)),
        heldKeys: new Set(),
        queue: Promise.resolve(),
        gone: false,
      }
      viewer.heldKeys = new Set(Object.keys(viewer.view))
      // The viewer is one before its snapshot goes out, so that an action that its client sends while it takes
      // the snapshot in is heard. A viewer whose snapshot did not go out is not one: it is let go, and the error
      // goes to the host, which never sees it subscribed.
      viewers.set(info.id, viewer)
      room.viewers.set(info.id, viewer)
      try {
        for (const each of snapshot(room, viewer)) info.send(each)
      } catch (error) {
        viewers.delete(info.id)
        room.viewers.delete(info.id)
        throw error
      }
    },
    async reopen(viewerId, args) {
      const viewer = viewers.get(viewerId)
      if (!viewer) return
      viewer.view = viewOf({
        workspaceId: viewer.room.workspaceId,
        ...agentOf(viewer.info),
        ...(args === undefined ? {} : { args }),
        invoker: viewer.info.invoker,
      })
      viewer.outbox.push({ kind: 'patch', patch: { path: '/view', value: viewer.view } })
      schedule(viewer.room)
    },
    receive(viewerId, up, invoker) {
      const viewer = viewers.get(viewerId)
      if (!viewer) return Promise.resolve()
      const next = viewer.queue.then(() => handle(viewer, up, invoker))
      viewer.queue = next.catch(() => undefined)
      return track(next)
    },
    unsubscribe(viewerId) {
      const ticket = joining.get(viewerId)
      if (ticket) {
        ticket.cancelled = true
        joining.delete(viewerId)
      }
      const viewer = viewers.get(viewerId)
      if (viewer) drop(viewer)
    },
  }

  return {
    id: panelId,
    server,
    model: (workspaceId) => roomFor(workspaceId).handle as SurfaceModel<never>,
    setLayout(layout) {
      const next = compiled(layout)
      const before = new Map(components.map((each) => [each.id, JSON.stringify(each)]))
      const changed = next.filter((each) => before.get(each.id) !== JSON.stringify(each))
      components = next
      for (const room of rooms.values()) {
        if (room.viewers.size === 0) continue
        flush(room)
        for (const viewer of [...room.viewers.values()]) {
          // A reader holds at most 5,000 components, every one sent since its
          // snapshot included. A layout that would pass that ends the
          // subscription, and the host subscribes the viewer again for a fresh snapshot.
          const held = new Set([...viewer.componentIds, ...changed.map((each) => each.id)])
          if (held.size > COMPONENT_LIMITS_IN_READER) close(viewer)
          else if (changed.length > 0) {
            viewer.componentIds = held
            deliver(viewer, [
              down(room, viewer, [
                {
                  version: SURFACE_PROTOCOL_VERSION,
                  updateComponents: { surfaceId: room.surfaceId, components: changed },
                },
              ]),
            ])
          }
        }
      }
    },
    view(viewerId) {
      const viewer = viewers.get(viewerId)
      if (!viewer) throw new Error(`No viewer "${viewerId}" views panel "${panelId}".`)
      return viewWriter(() => [viewer])
    },
    views: (workspaceId) => viewWriter(() => [...(rooms.get(keyOf(workspaceId))?.viewers.values() ?? [])]),
    viewers: (workspaceId) =>
      [...viewers.values()]
        .filter((viewer) => workspaceId === undefined || viewer.room.workspaceId === workspaceId)
        .map(listed),
    async settled() {
      for (let round = 0; round < 100 && busy.size > 0; round++) await Promise.allSettled([...busy])
    },
    forget(workspaceId) {
      const key = keyOf(workspaceId)
      const room = rooms.get(key)
      if (!room) return true
      if (room.viewers.size > 0 || [...joining.values()].some((ticket) => ticket.room === room)) return false
      if (room.timer) clearTimeout(room.timer)
      room.timer = null
      room.release?.()
      room.release = null
      room.forgotten = true
      rooms.delete(key)
      return true
    },
  }
}

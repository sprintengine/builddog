// The reader: one surface, held in the client that draws it. It takes the
// worker's A2UI 1.0 messages, keeps the surface's components and its data
// model, and gives the tree that the catalogue's checker (tree.ts) and each
// client's own controls draw. Presses and edits come back into it: an edit of
// a bound value is written to the local data model at once, a client function
// runs at once, and an event becomes one `action` message for the worker,
// with its context resolved against the data.
//
// Every message is hostile input to the window: the reader never throws into
// it, never runs a side effect while it draws, and never does unbounded work
// (docs/design/extension-surfaces.md, section 4).
//
// This is the only module that imports `@a2ui/web_core`, and only its root
// entry: the package's zod 3 stays behind it, and its renderers, web
// components and styles are never loaded.
//
// The data is kept in two layers. The first is the data as the worker last
// sent it, with this viewer's own writes on it (a two-way binding, `set`,
// `toggle` and `clear`), which are local and stay local. The second is the
// viewer's pending edits: a change to shared data that the viewer made at
// once (a card moved on a board), numbered, and sent to the worker. What is
// drawn is the first layer with the pending edits replayed over it, so an
// update that the worker sent before it saw an edit cannot undo it. The
// worker's updates are written to the first layer, never to what is drawn,
// and what is drawn is made again from it. Each envelope from the worker is
// one transaction: all of its messages are applied, or none of them. It says
// which actions the worker has dealt with (`SurfaceDown.appliedEdit`), and
// their edits are dropped: their effect is in the worker's data by then, or
// the worker refused them and the change goes back. No timer lets an edit go.

import {
  Catalog,
  DataContext,
  DataModel,
  MessageProcessor,
  RELAXED_VALIDATION,
  type SurfaceModel,
} from '@a2ui/web_core'

import {
  COMPONENT_CATALOG,
  COMPONENT_LIMITS,
  componentEditCallback,
  componentValueControl,
  isComponentName,
  type PropSpec,
} from '../../extension-sdk/src/components/catalog.js'
import {
  componentsCatalogDocument,
  SURFACE_VIEW_STATE,
  surfaceCheckEffect,
  surfaceContent,
  treePropName,
} from '../../extension-sdk/src/components/surface-catalog.js'
import { parseComponentTree, type ComponentTreeResult } from '../../extension-sdk/src/components/tree.js'
import type { SurfaceDown, SurfaceUp } from '../../extension-sdk/src/surfaces/envelope.js'
import {
  createSurfaceFunctions,
  type FunctionHost,
  type FunctionScope,
  type SurfaceChatQuote,
  type SurfaceChatTarget,
  type SurfaceFileTarget,
} from './functions.js'
import {
  POSITION_KEY,
  fitsSurfaceLimits,
  isActingFunction,
  pathSegments,
  readSurfaceMessage,
  SURFACE_MESSAGE_LIMITS,
  type SurfaceActionMessage,
  type SurfaceApplied,
  type SurfaceMessageKind,
} from './messages.js'

export type SurfaceReaderOptions = {
  /** Where an action goes: to the extension's worker, in the envelope that numbers a local change. */
  send(up: SurfaceUp): void
  /** Opens an https, http or mailto address, after a press (`openUrl`). */
  openUrl?(url: string): void
  /** Brings a chat to the front, by its agent id, in the workspace named or the surface's, after a press (`openChat`). */
  openChat?(chat: SurfaceChatTarget): void
  /** Brings a file of the surface's workspace to the front, at a line and a column, after a press (`openFile`). */
  openFile?(file: SurfaceFileTarget): void
  /** Puts a passage in a chat's message box as a quote, after a press (`quoteInChat`). It is never sent. */
  quoteInChat?(quote: SurfaceChatQuote): void
  /** The viewer's language, for the format functions. English by default. */
  locale?: string
  /** The time zone that `formatDate` shows; the machine's own when absent. */
  timeZone?: string
  /** The clock that stamps an action; `Date.now` by default. */
  now?(): number
}

/** The tree to draw, checked by the catalogue's checker, with what the reader itself warns of. */
export type SurfaceView = ComponentTreeResult

/**
 * What a component instance of the last view was drawn from, for a layer that
 * merges several servers' views of one door (merge.ts): the data path of the
 * list that its template drew its items from, and the data path of each prop
 * that is bound straight to one (`text` included). Paths are absolute, as
 * they were resolved for that instance.
 */
export type SurfaceDrawnNode = {
  list?: string
  bound?: Readonly<Record<string, string>>
  /** A value control's change that only writes its value here, and sends the worker nothing. */
  writesOnly?: string
}

/**
 * The name of a component instance in the tree: the root is `"root"`, a
 * static child adds `/` and its quoted id, and an item of a template adds its
 * quoted key in brackets. A tree node's `key` is its id or its item's key, so
 * a walk of the tree names each instance as the reader does.
 */
export function surfaceChildInstance(parent: string | null, key: string, item: boolean): string {
  if (parent === null) return JSON.stringify(key)
  return item ? `${parent}[${JSON.stringify(key)}]` : `${parent}/${JSON.stringify(key)}`
}

/**
 * What became of an envelope from the worker: applied, or refused itself, and
 * either way the sentence of an action of this viewer's that the worker
 * refused. An envelope whose messages are refused still answers the actions.
 */
export type SurfaceReceived = { ok: true; refused?: string } | { ok: false; error: string; refused?: string }

export type SurfaceReader = {
  /** Applies one message with no envelope, or a list of them in order, stopping at the first that is refused. */
  apply(messages: unknown): SurfaceApplied
  /**
   * Applies one envelope from the worker: its messages, all of them or none,
   * then the answer to this viewer's actions. The edits up to `appliedEdit`
   * are dropped, and a refused action comes back as `refused`, the sentence to
   * show.
   */
  receive(down: SurfaceDown): SurfaceReceived
  /** The surface as a checked tree; a null tree while there is no surface or no root. */
  view(): SurfaceView
  /**
   * A press or an edit from the drawn tree: its callback id, its arguments, a
   * value control's edit number, and whether the window granted this press a
   * gesture (its stationary rule). Only a press on a Button, IconButton,
   * ListItem, Link or MenuItem with that grant may run a function that needs a
   * press; the reader never grants one itself.
   */
  dispatch(callback: string, args: readonly unknown[], options?: { edit?: number; gesture?: boolean }): void
  /**
   * An action that no drawn component sends: a surface door's navigation
   * (`nav.select`, `nav.create`, `nav.menu`). It goes to the worker numbered,
   * as a press does, from the source `nav`. `write` is written into the
   * viewer's own data first, as a bound control writes what it edits.
   */
  act(name: string, context: Record<string, unknown>, write?: { path: string; value: unknown }): void
  /** The value at a path of the data as it is drawn: the worker's, with this viewer's writes and pending edits. */
  read(path?: string): unknown
  /** What each component instance of the current view was drawn from, by instance (`surfaceChildInstance`). */
  drawn(): ReadonlyMap<string, SurfaceDrawnNode>
  /**
   * A short fingerprint of the surface's components as the worker sent them,
   * the same for two surfaces with the same layout; empty with no surface.
   */
  layout(): string
  /** The surface the reader holds, if any. */
  readonly surfaceId: string | null
  /** The revision of the shared model that the last envelope carried; zero before any. */
  readonly revision: number
  /** The numbers of the edits sent and not yet answered, oldest first. */
  readonly pendingEdits: readonly number[]
  /** Called after anything that changes the view. Answers a function that stops it. */
  subscribe(listener: () => void): () => void
  dispose(): void
}

/**
 * Where a value lives, named so that it is found again in data that has
 * changed: a path, or the item of the list at the path so far whose key is
 * `key`. A pending edit is kept in these terms, since the worker's next
 * update may have reordered the lists it touches.
 */
type Step = { path: string } | { keyPath: string; key: string }

/**
 * Where a component is drawn: its item's path and index, and the same as
 * steps by key (null when it has none). Inside a card of a board, `card` says
 * which step is the card's, so that the card is found in whichever lane holds
 * it.
 */
type Scope = { path: string; index?: number; keyed: readonly Step[] | null; card?: CardStep }

/** The step of a scope's keyed steps that is a board's card. */
type CardStep = { board: BoardRecord; at: number }

/**
 * A lane of a board: where its cards' list is, when it is drawn from data, its
 * count when that is bound, and its cards as drawn, in order, each with its
 * item's key.
 */
type LaneRecord = {
  list: readonly Step[] | null
  keyPath: string | null
  count: readonly Step[] | null
  cards: { id: string; key: string | null }[]
}

/** A board's lanes by their ids, and the lane and item key of each card, as last drawn. */
type BoardRecord = {
  lanes: Map<string, LaneRecord>
  cards: Map<string, { lane: string; key: string | null }>
}

/** What a node is built inside: a board, a lane of it, and the key of the template item it is. */
type Owner = { board?: BoardRecord; lane?: { id: string; record: LaneRecord }; item?: string }

/** A change to shared data that this viewer made at once and the worker has not answered yet. */
type PendingEdit = {
  number: number
  /**
   * Makes the change in what is drawn, and answers the paths that it changed:
   * the lists, and the counts. False when what it changes is gone.
   */
  run(model: DataModel): readonly string[] | false
}

/** At most this many edits wait for the worker; a change past it is sent without being drawn ahead. */
const MAX_PENDING_EDITS = 64

/** The most messages that one envelope from the worker may carry. The worker's panel keeps to it. */
export const SURFACE_ENVELOPE_MAX_MESSAGES = 256

/** What a write of the worker's replaced, so that a refused envelope can be taken back. */
type Undo = { path: string; value: unknown }

/** One message of an envelope, read. */
type ReadMessage = { kind: SurfaceMessageKind; body: Record<string, unknown>; raw: unknown }

/** What an envelope's messages did: the paths that they wrote, or why they were refused. */
type Transaction = { ok: true; written: readonly string[] } | { ok: false; error: string }

/** The fields of an `updateDataModel`. */
const UPDATE_FIELDS = new Set(['surfaceId', 'path', 'value'])

/**
 * Writes a value at a path, and notes what it replaced in `log`: the old
 * value, or the shallowest container on the way that the write makes.
 */
function loggedSet(model: DataModel, path: string, value: unknown, log: Undo[] | null): void {
  if (log) {
    let restore: Undo = { path, value: model.get(path) as unknown }
    if (path !== '/') {
      const parts = path.split('/')
      for (let end = 2; end < parts.length; end += 1) {
        const at = parts.slice(0, end).join('/')
        const held: unknown = model.get(at)
        if (held === undefined || held === null) {
          restore = { path: at, value: held }
          break
        }
      }
    }
    log.push(restore)
  }
  model.set(path, value)
}

/** Takes back the writes in `log`, newest first. */
function undoWrites(model: DataModel, log: readonly Undo[]): void {
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const { path, value } = log[index]!
    try {
      if (value === undefined) model.delete(path)
      else model.set(path, value, true)
    } catch {
      // A write that could not be made left nothing to take back.
    }
  }
}

/**
 * Overlays whose `open` is the viewer's own data (SURFACE_VIEW_STATE): the
 * callback by which the component writes it, and what it writes. A Dialog
 * and a Drawer are closed by the person (Escape, the scrim, a close or cancel
 * button); a Menu opens from its button and closes as an item is chosen.
 */
const OPEN_STATE: Readonly<Record<string, { change: string; value(args: readonly unknown[]): boolean }>> = {
  Dialog: { change: SURFACE_VIEW_STATE.Dialog.change, value: () => false },
  Drawer: { change: SURFACE_VIEW_STATE.Drawer.change, value: () => false },
  Menu: { change: SURFACE_VIEW_STATE.Menu.change, value: (args) => args[0] === true },
}

/** What a callback id in the drawn tree runs. */
type Handler = {
  componentId: string
  type: string
  /** The prop the callback stands for. */
  prop: string
  scope: Scope
  /** The value props that are bound, and their bindings, written when the person edits them. */
  writes?: Record<string, string>
  /** The A2UI action of the prop, if the author gave one. */
  action?: unknown
  /** A Board's lanes and cards, for its move. */
  board?: BoardRecord
  /** The binding of a Dialog's `open`, which its confirm closes. */
  closes?: string
}

type DataBinding = { '@path': string }
type ChildTemplate = { componentId: string; path: string; key: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isBinding(value: unknown): value is DataBinding {
  return isPlainObject(value) && typeof value['@path'] === 'string' && Object.keys(value).length === 1
}

/** A boolean as A2UI reads one: a check's result counts as its `valid`. */
function isTrue(value: unknown): boolean {
  return value === true || (isPlainObject(value) && value.valid === true)
}

/** The values that an AgentPicker's choice is made of: the only props of it that a pick writes. */
const AGENT_CHOICE: ReadonlySet<string> = new Set(['cli', 'model', 'effort'])

/**
 * What a value control shows when the path that its value is bound to holds
 * nothing: the default that the component gives, by the prop named here, or
 * else its empty value, rather than keeping what was typed. So the worker
 * clears a form by removing the path, and holds nothing of the draft. A
 * Slider and Tabs have no empty value, and keep what they show.
 */
const EMPTY_VALUE: Readonly<Record<string, { empty: unknown; default: string }>> = {
  Input: { empty: '', default: 'defaultValue' },
  Textarea: { empty: '', default: 'defaultValue' },
  Switch: { empty: false, default: 'defaultChecked' },
  Checkbox: { empty: false, default: 'defaultChecked' },
  Collapsible: { empty: false, default: 'defaultOpen' },
  Select: { empty: '', default: 'defaultValue' },
  RadioGroup: { empty: '', default: 'defaultValue' },
  Table: { empty: [], default: 'defaultSelected' },
  Tree: { empty: '', default: 'defaultSelected' },
  Timeline: { empty: '', default: 'defaultSelected' },
  DateTimeInput: { empty: null, default: 'defaultValue' },
}

/** The presses that the window may grant a gesture to: a press on a control that a person aims at and clicks. */
const GESTURE_PRESSES: Readonly<Record<string, string>> = {
  Button: 'onPress',
  IconButton: 'onPress',
  ListItem: 'onPress',
  Link: 'onPress',
  MenuItem: 'onSelect',
}

function isGesturePress(handler: Handler): boolean {
  return Object.hasOwn(GESTURE_PRESSES, handler.type) && GESTURE_PRESSES[handler.type] === handler.prop
}

function isTemplate(value: unknown): value is ChildTemplate {
  return isPlainObject(value) && typeof value.componentId === 'string' && typeof value.path === 'string'
}

/** Props of a component that the reader handles itself, not as one of its component's props. */
const STRUCTURE = new Set(['text', 'children', 'visible', '@checks', '@accessibility', '@metadata', '@catalogId'])

let schemaCatalog: Catalog<never> | null = null
/** The catalogue's document, loaded once: its components and the schemas of its functions. */
function catalogSchemas(): Catalog<never> {
  schemaCatalog ??= Catalog.fromJson(componentsCatalogDocument()) as Catalog<never>
  return schemaCatalog
}

/** A function's view of the data from where it is called. Its writes go through `write`, which keeps both layers. */
function functionScope(
  context: DataContext,
  spend: (cost: number) => boolean,
  write: (target: string, value: unknown) => void,
): FunctionScope {
  return {
    spend,
    resolvePath: (path) => context.resolvePath(path),
    read: (path) => context.dataModel.get(path),
    write: (path, value) => write(context.resolvePath(path), value),
    remove: (path) => write(context.resolvePath(path), undefined),
    resolve: (value) => context.resolveDynamicValue(value),
  }
}

/** The value that an edit callback carries, as the bound value prop holds it. */
function editedValue(type: string, args: readonly unknown[]): unknown {
  const open = Object.hasOwn(OPEN_STATE, type) ? OPEN_STATE[type] : undefined
  if (open) return open.value(args)
  const arg = args[0]
  if (type === 'Table') return isPlainObject(arg) ? arg.keys : undefined
  if (type === 'Tree' || type === 'Timeline') return isPlainObject(arg) ? arg.key : undefined
  return arg
}

/**
 * The viewer's `/view` after the worker wrote `written` over it as a whole (a
 * snapshot, a write at `/view`, or a replacement of the whole model). Each key
 * that the worker wrote wins, and the viewer keeps its own values under every
 * other key: what it has open and what it has typed. With nothing written, the
 * viewer's own view stays as it is.
 */
function mergedView(own: unknown, written: unknown): unknown {
  if (written === undefined) return own
  if (isPlainObject(own) && isPlainObject(written)) return { ...own, ...written }
  return written
}

/**
 * What is wrong with the overlays of a surface's components, or null: a
 * Dialog, a Drawer or a Menu with a bound `open` that is drawn in an item of
 * a template. Its `open` is one absolute path under `/view`, so one flag
 * would open it on every item at once. The components are the ones held,
 * with a message's over them.
 */
function overlayInTemplateProblem(
  incoming: readonly unknown[],
  held: SurfaceModel['componentsModel'] | null,
): string | null {
  const defs = new Map<string, { type: string; props: Record<string, unknown> }>()
  if (held)
    for (const [id, model] of held.entries)
      defs.set(id, { type: model.type, props: model.properties as Record<string, unknown> })
  for (const each of incoming)
    if (isPlainObject(each) && typeof each.id === 'string' && typeof each.component === 'string')
      defs.set(each.id, { type: each.component, props: each })
  const queue: string[] = []
  for (const { props } of defs.values()) if (isTemplate(props.children)) queue.push(props.children.componentId)
  const seen = new Set<string>()
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue
    seen.add(id)
    const def = defs.get(id)
    if (!def) continue
    if (Object.hasOwn(SURFACE_VIEW_STATE, def.type) && def.props.open !== undefined)
      return `The ${def.type} ${JSON.stringify(id.slice(0, 64))} is drawn in each item of a list, and its open is one path under /view, so it would open on every item at once. Keep one ${def.type} outside the list, and keep the chosen item under /view.`
    const children = def.props.children
    if (Array.isArray(children)) {
      for (const child of children) if (typeof child === 'string') queue.push(child)
    } else if (isTemplate(children)) queue.push(children.componentId)
  }
  return null
}

/** The text of a key, or null for a value that cannot be one. */
const asKey = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null

/** The value at a path relative to a value, read without the A2UI package. */
function readAt(value: unknown, path: string): unknown {
  let current = value
  for (const raw of path.split('/')) {
    if (raw === '') continue
    const segment = raw.replace(/~1/gu, '/').replace(/~0/gu, '~')
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/u.test(segment)) return undefined
      current = current[Number(segment)]
    } else if (isPlainObject(current) && Object.hasOwn(current, segment)) current = current[segment]
    else return undefined
  }
  return current
}

/** A binding's path as steps: an absolute one starts afresh, a relative one goes on from the scope. */
function keyedPath(path: string, scope: Scope): readonly Step[] | null {
  if (path.startsWith('/')) return [{ path }]
  return scope.keyed && [...scope.keyed, { path }]
}

/**
 * Where a keyed location is in this data, as a JSON Pointer, or null when an
 * item on the way is gone. It starts at the root, or at `start`.
 */
function locate(steps: readonly Step[], model: DataModel, start = ''): string | null {
  let pointer = start
  for (const step of steps) {
    if ('path' in step) {
      const path = step.path.replace(/\/+$/u, '')
      pointer = step.path.startsWith('/') ? path : path === '' ? pointer : `${pointer}/${path}`
      continue
    }
    const list: unknown = model.get(pointer || '/')
    if (!Array.isArray(list)) return null
    const index =
      step.keyPath === POSITION_KEY
        ? Number(step.key) < list.length
          ? Number(step.key)
          : -1
        : list.findIndex((item) => asKey(readAt(item, step.keyPath)) === step.key)
    if (index < 0) return null
    pointer = `${pointer}/${index}`
  }
  return pointer || '/'
}

/** Adds to a lane's count that is bound to a number, never below zero, and answers where it is when it did. */
function addToCount(model: DataModel, count: readonly Step[] | null, delta: number): string | null {
  const at = count && locate(count, model)
  if (!at) return null
  const value: unknown = model.get(at)
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  model.set(at, Math.max(0, value + delta))
  return at
}

/**
 * Where a card of a board is in this data: the list that holds it, its index
 * there, and the lane whose list that is. A card is found by its key in any
 * lane, since a pending move, or the worker, may have put it in another.
 */
function findCard(
  board: BoardRecord,
  key: string,
  model: DataModel,
): { pointer: string; list: unknown[]; index: number; lane: string; record: LaneRecord } | null {
  for (const [lane, record] of board.lanes) {
    if (!record.list || !record.keyPath) continue
    const pointer = locate(record.list, model)
    const list: unknown = pointer === null ? undefined : model.get(pointer)
    if (pointer === null || !Array.isArray(list)) continue
    const keyPath = record.keyPath
    const index = list.findIndex((item) => asKey(readAt(item, keyPath)) === key)
    if (index >= 0) return { pointer, list, index, lane, record }
  }
  return null
}

/**
 * A Board's move with the card that it lands before: `beforeCardId` is the
 * card drawn at `index` in the lane that it entered, counted without the
 * moved card, or null for the end of the lane. The drawn list leaves out
 * items that are hidden, unkeyed or doubled, so the drawn index is not a
 * place in the data's list, and the neighbour is.
 */
function withNeighbour(board: BoardRecord, move: unknown): unknown {
  if (!isPlainObject(move)) return move
  const { cardId, toLaneId, index } = move
  const to = typeof toLaneId === 'string' ? board.lanes.get(toLaneId) : undefined
  if (!to || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return move
  const before = to.cards.filter((card) => card.id !== cardId)[index]
  return { ...move, beforeCardId: before?.id ?? null }
}

/**
 * A Board's move (`$event` of its `onMove`, with its neighbour) as a pending
 * edit: the card is found by its key in whichever lane holds it, taken out,
 * and put before its neighbour in the list of the lane that it entered, or at
 * its end when the neighbour has gone, and each lane's count, when it is
 * bound, follows. It is dropped only when the card is in no lane, or the
 * lane that it entered is gone. Null when the board's lanes or the card are
 * not drawn from data through keyed templates: such a move goes to the worker
 * and the card is drawn where the data says.
 */
function boardMoveEdit(board: BoardRecord, move: unknown): PendingEdit['run'] | null {
  if (!isPlainObject(move)) return null
  const { cardId, toLaneId, index } = move
  if (typeof cardId !== 'string' || typeof toLaneId !== 'string') return null
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return null
  const card = board.cards.get(cardId)
  const to = board.lanes.get(toLaneId)
  if (!card || card.key === null || !to?.list || !to.keyPath) return null
  const key = card.key
  const target = to.list
  const keyPath = to.keyPath
  const neighbour = typeof move.beforeCardId === 'string' ? board.cards.get(move.beforeCardId) : undefined
  const beforeKey = neighbour?.key ?? null
  return (model) => {
    const found = findCard(board, key, model)
    const entered = locate(target, model)
    if (!found || entered === null) return false
    const enteredList: unknown = model.get(entered)
    if (!Array.isArray(enteredList)) return false
    const rest = [...found.list]
    const [item] = rest.splice(found.index, 1)
    const into = found.pointer === entered ? rest : [...enteredList]
    const at = beforeKey === null ? -1 : into.findIndex((each: unknown) => asKey(readAt(each, keyPath)) === beforeKey)
    into.splice(at < 0 ? into.length : at, 0, item)
    const changed = [found.pointer]
    model.set(found.pointer, rest)
    if (found.pointer !== entered) {
      model.set(entered, into)
      changed.push(entered)
    }
    if (found.lane !== toLaneId) {
      const left = addToCount(model, found.record.count, -1)
      const added = addToCount(model, to.count, 1)
      if (left) changed.push(left)
      if (added) changed.push(added)
    }
    return changed
  }
}

export function createSurfaceReader(options: SurfaceReaderOptions): SurfaceReader {
  const listeners = new Set<() => void>()
  /** Whether an action is running: only then may a function change the data or ask the host for anything. */
  let acting = false
  /** Whether the running action is a press that the window granted a gesture. */
  let activated = false
  /** What is left of the budget of the work that is running: a build, or an action. Null between them. */
  let budget: { left: number } | null = null
  /** Charges work to the running budget; false once it is spent. */
  const spend = (cost: number): boolean => {
    if (!budget) return true
    budget.left -= cost
    return budget.left >= 0
  }
  const host: FunctionHost = {
    locale: options.locale ?? 'en',
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    // Asked only from an action that the window granted a gesture; the A2UI reader checks the same.
    openUrl: (url) => {
      if (activated) options.openUrl?.(url)
    },
    openChat: (chat) => {
      if (activated) options.openChat?.(chat)
    },
    openFile: (file) => {
      if (activated) options.openFile?.(file)
    },
    quoteInChat: (quote) => {
      if (activated) options.quoteInChat?.(quote)
    },
  }
  const implementations = createSurfaceFunctions(host)
  const schemas = catalogSchemas()
  const functions = [...schemas.functions.values()].map((api) => ({
    name: api.name,
    returnType: api.returnType,
    ...(api.allowedCallers ? { allowedCallers: api.allowedCallers } : {}),
    ...(api.requiresUserActivation ? { requiresUserActivation: api.requiresUserActivation } : {}),
    get schema() {
      return api.schema
    },
    execute: (args: Record<string, unknown>, context: DataContext) => {
      // Drawing reads the surface and never changes it. A message that calls one of these outside an action
      // is refused when it is applied (messages.ts), so this only holds the line behind that check.
      if (!acting && isActingFunction(api.name)) throw new Error(`${api.name} runs only from an action`)
      // Each call is charged for itself and for the items of its arguments. The A2UI reader catches what a
      // function throws, so a spent budget is also remembered, and whoever set it refuses the work.
      if (!spend(callCost(args))) throw new Error('the budget for drawing is spent')
      return implementations[api.name]!(
        args,
        functionScope(context, spend, (target, value) => writeLocal(target, value, actingScope)),
      )
    },
  }))
  const catalog = schemas.withEntries([...schemas.components.values()], functions)
  // A surface may be built in several messages, so a reference to a component
  // that has not arrived yet is allowed; a component the catalogue lacks is not.
  const makeProcessor = () =>
    new MessageProcessor([catalog], undefined, {
      validationConfig: { ...RELAXED_VALIDATION, allowUnknownElements: false },
    })
  let processor = makeProcessor()

  /** The surface as drawn: its data model is `confirmed` with the pending edits replayed over it. */
  let surface: SurfaceModel | null = null
  /** The data as the worker last sent it, with this viewer's own writes on it. */
  let confirmed: DataModel | null = null
  /** The edits sent and not yet answered, oldest first. */
  let pending: PendingEdit[] = []
  /**
   * Where what is drawn differs from `confirmed`: the paths that the pending
   * edits changed, as they last ran. Everywhere else the two hold the same.
   */
  let touched = new Set<string>()
  /** The number of the last action sent; the next is one more. */
  let lastEdit = 0
  /** The number of the last action that the worker has answered. */
  let answered = 0
  let revision = 0
  /** Where the press being dispatched was drawn, so that a function's write finds its item in both layers. */
  let actingScope: Scope | null = null
  let cached: SurfaceView | null = null
  /** What each instance of the cached view was drawn from. */
  let drawnNodes = new Map<string, SurfaceDrawnNode>()
  /** The fingerprint of the components, made again after they change. */
  let layoutPrint: string | null = null
  /** Callback ids by the component instance and prop they stand for, kept while they are drawn. */
  let ids = new Map<string, string>()
  let handlers = new Map<string, Handler>()
  let counter = 0
  /** The newest edit applied for each callback: the reader applies an edit at once, so it is the ack. */
  const edits = new Map<string, number>()
  /** What went wrong with presses and edits since the last message (`note`). */
  const noted = new Set<string>()

  const changed = () => {
    cached = null
    for (const listener of [...listeners]) listener()
  }

  /**
   * Makes a pending edit in what is drawn, and notes the paths that it
   * changed. False when what it changes is gone, so the edit is dropped.
   */
  function drawEdit(edit: PendingEdit): boolean {
    if (!surface) return false
    const changed = edit.run(surface.dataModel)
    if (!changed) return false
    for (const path of changed) touched.add(path)
    return true
  }

  /**
   * Where a path that is drawn is in `confirmed`. With no pending edit the two
   * have one shape. With one, an item may be elsewhere in the drawn lists, so a
   * path inside the item that was pressed is found again by its keys.
   */
  function confirmedPath(target: string, scope: Scope | null): string | null {
    if (!scope || !confirmed || pending.length === 0 || scope.path === '/') return target
    if (target !== scope.path && !target.startsWith(`${scope.path}/`)) return target
    const own = scope.keyed && (locate(scope.keyed, confirmed) ?? locateCard(scope, confirmed))
    if (own === null) return null
    return `${own === '/' ? '' : own}${target.slice(scope.path.length)}` || '/'
  }

  /**
   * Where the item of a scope inside a card is in this data, when the card is
   * in another lane than the one it is drawn in: a pending move put it there.
   */
  function locateCard(scope: Scope, model: DataModel): string | null {
    if (!scope.card || !scope.keyed) return null
    const step = scope.keyed[scope.card.at]
    if (!step || !('keyPath' in step)) return null
    const found = findCard(scope.card.board, step.key, model)
    return found && locate(scope.keyed.slice(scope.card.at + 1), model, `${found.pointer}/${found.index}`)
  }

  /**
   * A write of this viewer's own: to what is drawn and to `confirmed`, so no
   * update or replay undoes it. A path that the data cannot hold throws, and
   * the caller says so.
   */
  function writeLocal(target: string, value: unknown, scope: Scope | null): void {
    if (!surface || !confirmed) return
    const own = confirmedPath(target, scope)
    if (value === undefined) surface.dataModel.delete(target)
    else surface.dataModel.set(target, value, true)
    if (own === null) return
    if (value === undefined) confirmed.delete(own)
    else confirmed.set(own, value, true)
  }

  /** What is wrong with an envelope's messages taken together, or null. */
  function transactionProblem(read: readonly ReadMessage[]): string | null {
    const creates = read[0]?.kind === 'createSurface'
    const id = creates ? (read[0]!.body.surfaceId as string) : (surface?.id ?? null)
    let components = 0
    for (const [index, { kind, body }] of read.entries()) {
      if (kind === 'createSurface' && index !== 0)
        return 'A createSurface starts the surface over, so it comes first in its envelope.'
      if (kind === 'deleteSurface' && index !== read.length - 1)
        return 'A deleteSurface ends the surface, so it comes last in its envelope.'
      if (kind === 'createSurface' || kind === 'updateComponents') components += 1
      const named = body.surfaceId as string
      if (kind === 'createSurface' && surface && surface.id !== named)
        return 'This reader already holds another surface; one reader holds one surface.'
      if (kind !== 'createSurface' && named !== id)
        return `There is no surface ${JSON.stringify(named.slice(0, 200))} to apply a ${kind} message to.`
      if (kind === 'updateDataModel') {
        const extra = Object.keys(body).find((field) => !UPDATE_FIELDS.has(field))
        if (extra !== undefined)
          return `An updateDataModel has a field ${JSON.stringify(extra.slice(0, 64))}; it has only surfaceId, path and value.`
        const path = body.path
        if (path !== undefined && (typeof path !== 'string' || (path !== '' && !path.startsWith('/'))))
          return 'An updateDataModel names its path as a JSON Pointer that starts with /.'
        if ((path === undefined || path === '' || path === '/') && !isPlainObject(body.value))
          return 'An updateDataModel that replaces the whole model gives it as an object.'
      }
      // A new surface counts only its own components; an update counts those it adds to the ones held.
      if ((kind === 'createSurface' || kind === 'updateComponents') && Array.isArray(body.components)) {
        const held = kind === 'updateComponents' && surface ? surface.componentsModel : null
        const added = new Set<string>()
        for (const each of body.components)
          if (isPlainObject(each) && typeof each.id === 'string' && !held?.has(each.id)) added.add(each.id)
        if ((held?.size ?? 0) + added.size > COMPONENT_LIMITS.maxNodes)
          return `A surface holds at most ${COMPONENT_LIMITS.maxNodes} components.`
        const overlay = overlayInTemplateProblem(body.components, held)
        if (overlay) return overlay
      }
    }
    if (components > 1)
      return 'An envelope carries at most one createSurface or updateComponents; put its components in one message.'
    return null
  }

  /**
   * A write of the worker's to its layer. The worker may write the viewer's own
   * view, and wins at the paths that it writes: a write below `/view` touches
   * that path only, and a write of `/view` as a whole, or of the whole model,
   * is taken key by key. Answers the paths that it changed.
   */
  function writeWorker(model: DataModel, path: string, value: unknown, log: Undo[] | null): string[] {
    const ownView: unknown = path === '/' || path === '/view' ? model.get('/view') : undefined
    loggedSet(model, path, value, log)
    if (ownView === undefined || (path !== '/' && value === undefined)) return [path]
    const written: unknown = path === '/' ? (isPlainObject(value) ? value.view : undefined) : value
    loggedSet(model, '/view', mergedView(ownView, written), log)
    return [path, '/view']
  }

  /**
   * Applies an envelope's messages as one transaction: each is read and
   * checked, the data is written to the worker's layer, and the components to
   * the surface, and if anything is refused, nothing is kept. What is drawn is
   * left to the caller, which makes it again once.
   */
  function applyTransaction(list: readonly unknown[]): Transaction {
    const read: ReadMessage[] = []
    for (const raw of list) {
      const one = readSurfaceMessage(raw)
      if (!one.ok) return one
      read.push({ kind: one.kind, body: one.body, raw: one.message })
    }
    const problem = transactionProblem(read)
    if (problem) return { ok: false, error: problem }
    const refused = (kind: SurfaceMessageKind, error: unknown): Transaction => ({
      ok: false,
      error: `The ${kind} message was refused: ${faultText(error)}`,
    })

    const first = read[0]
    // A surface created again (a viewer that subscribes anew) starts over, but only once the new one is
    // accepted: it is built apart, and a refusal leaves the surface on screen and its local writes as they were.
    let candidate: ReturnType<typeof makeProcessor> | null = null
    let target = confirmed
    if (first?.kind === 'createSurface') {
      candidate = makeProcessor()
      try {
        candidate.processMessages(first.raw as never)
      } catch (error) {
        candidate.dispose()
        return refused(first.kind, error)
      }
      const made = candidate.model.getSurface(first.body.surfaceId as string) as SurfaceModel | undefined
      target = new DataModel(made?.dataModel.get('/') ?? {})
      // A viewer that subscribes again keeps its own view, but for the keys that the worker holds for it.
      const ownView: unknown = confirmed?.get('/view')
      if (ownView !== undefined) target.set('/view', mergedView(ownView, target.get('/view')))
    }
    // The data goes to the worker's layer only; what is drawn is made from it afterwards.
    const log: Undo[] | null = candidate ? null : []
    const written: string[] = []
    const takeBack = () => {
      if (log && target) undoWrites(target, log)
      candidate?.dispose()
    }
    for (const { kind, body } of read) {
      if (kind !== 'updateDataModel') continue
      const path = typeof body.path === 'string' && body.path !== '' ? body.path : '/'
      try {
        if (!target) throw new Error('there is no surface')
        written.push(...writeWorker(target, path, body.value, log))
      } catch (error) {
        takeBack()
        return refused(kind, error)
      }
    }
    // The model that the worker builds up is held to the limits of one message, so that copying and measuring
    // it is bounded. An envelope that would pass them is refused, and its writes are taken back.
    if ((written.length > 0 || candidate) && target && !fitsSurfaceLimits(target.get('/'))) {
      takeBack()
      return {
        ok: false,
        error: `The surface's data would be larger than BuildDog holds: at most ${SURFACE_MESSAGE_LIMITS.maxSize / 1024} KiB, ${SURFACE_MESSAGE_LIMITS.maxObjects} objects and lists, and ${SURFACE_MESSAGE_LIMITS.maxDepth} deep.`,
      }
    }
    const update = read.find((each) => each.kind === 'updateComponents')
    if (update)
      try {
        processor.processMessages(update.raw as never)
        layoutPrint = null
      } catch (error) {
        takeBack()
        return refused(update.kind, error)
      }

    if (candidate && first) {
      processor.dispose()
      processor = candidate
      layoutPrint = null
      surface = (processor.model.getSurface(first.body.surfaceId as string) as SurfaceModel | undefined) ?? null
      // A fresh snapshot: the edits sent before it will not be answered, and the numbers start again.
      confirmed = surface ? target : null
      pending = []
      touched = new Set()
      lastEdit = 0
      answered = 0
      if (surface && confirmed) surface.dataModel.set('/', confirmed.get('/'))
    }
    const last = read.at(-1)
    if (last?.kind === 'deleteSurface') {
      try {
        processor.processMessages(last.raw as never)
      } catch {
        // The surface is let go here whatever the A2UI reader says.
      }
      surface = null
      confirmed = null
      pending = []
      touched = new Set()
      ids = new Map()
      handlers = new Map()
      edits.clear()
      layoutPrint = null
    }
    return { ok: true, written: candidate ? [] : written }
  }

  /**
   * Makes what is drawn again after the worker's layer changed at `written`,
   * or after edits were dropped. What is drawn differs from `confirmed` only
   * where the pending edits changed it, so those paths and the written ones
   * are copied across, and the pending edits are made again over them. Only
   * what changed is copied, never the whole model, unless something cannot be
   * written where it was: then the whole model is copied once.
   */
  function redraw(written: readonly string[]): void {
    if (!surface || !confirmed) return
    const drawn = surface.dataModel
    const across = [...touched, ...written]
    touched = new Set()
    try {
      for (const path of across) {
        const value: unknown = confirmed.get(path)
        if (value === undefined) drawn.delete(path)
        else drawn.set(path, value, true)
      }
      pending = pending.filter(drawEdit)
    } catch {
      touched = new Set()
      drawn.set('/', confirmed.get('/'))
      pending = pending.filter((edit) => {
        try {
          return drawEdit(edit)
        } catch {
          return false
        }
      })
    }
  }

  function build(): SurfaceView {
    budget = { left: SURFACE_DRAW_BUDGET }
    try {
      return buildWithin()
    } finally {
      budget = null
    }
  }

  function buildWithin(): SurfaceView {
    const current = surface
    drawnNodes = new Map()
    if (!current || !current.componentsModel.has('root')) return { ok: true, tree: null, nodes: 0, warnings: [] }
    const warnings = new Set<string>()
    const nextIds = new Map<string, string>()
    const nextHandlers = new Map<string, Handler>()
    const nextDrawn = new Map<string, SurfaceDrawnNode>()
    /** The absolute path of a binding where it is drawn, or null when it cannot be resolved. */
    const boundPath = (ctx: DataContext, value: unknown): string | null => {
      if (!isBinding(value)) return null
      try {
        return ctx.resolvePath(value['@path'])
      } catch {
        return null
      }
    }
    let built = 0

    const context = (scope: Scope) => new DataContext(current, scope.path, scope.index)
    /** Charges work, and refuses the view once the budget is spent. */
    const charge = (cost: number) => {
      if (!spend(cost)) throw new Refusal(`The surface ${OVER_BUDGET}.`)
    }
    const resolve = (ctx: DataContext, value: unknown, what: string): unknown => {
      // An expression is charged for its size before it runs, so a long one is refused before its work is done.
      charge(expressionCost(value))
      let resolved: unknown
      try {
        resolved = ctx.resolveDynamicValue(value)
      } catch (error) {
        warnings.add(`${what}: ${faultText(error)}`)
        resolved = undefined
      }
      if (budget && budget.left < 0) throw new Refusal(`The surface ${OVER_BUDGET}.`)
      return resolved
    }
    const callback = (instance: string, prop: string, handler: Handler) => {
      const slot = `${instance}#${prop}`
      const id = ids.get(slot) ?? nextIds.get(slot) ?? `s${(counter += 1)}`
      nextIds.set(slot, id)
      nextHandlers.set(id, handler)
      return { $callback: id }
    }

    const node = (
      componentId: string,
      scope: Scope,
      instance: string,
      key: string,
      depth: number,
      owner: Owner,
    ): unknown => {
      if (depth > COMPONENT_LIMITS.maxDepth)
        throw new Refusal(`the surface is deeper than ${COMPONENT_LIMITS.maxDepth}`)
      charge(1)
      if (++built > COMPONENT_LIMITS.maxNodes)
        throw new Refusal(`the surface draws more than ${COMPONENT_LIMITS.maxNodes} components`)
      const model = current.componentsModel.get(componentId)
      if (!model) {
        warnings.add(`component ${JSON.stringify(componentId.slice(0, 64))} has not arrived; it is left out`)
        return null
      }
      const type = model.type
      if (!isComponentName(type)) return { type, key, props: {}, children: [] }
      const entry = COMPONENT_CATALOG[type]
      // The props by their tree-form names: a Lane's `laneId` is its `id` (surface-catalog.ts).
      const raw: Record<string, unknown> = {}
      for (const [name, value] of Object.entries(model.properties as Record<string, unknown>)) {
        const prop = STRUCTURE.has(name) ? name : treePropName(type, name)
        if (prop !== null) raw[prop] = value
      }
      const ctx = context(scope)
      const what = `${type} ${componentId}`
      const props: Record<string, unknown> = {}
      const specs = entry.props as Record<string, PropSpec>

      if (raw.visible !== undefined) {
        const visible = resolve(ctx, raw.visible, what)
        // A hidden component is not drawn, and neither is what it holds, so none of it is built.
        if (!isTrue(visible)) return null
      }
      const control = componentValueControl(type)
      const open = Object.hasOwn(OPEN_STATE, type) ? OPEN_STATE[type] : undefined
      const bound: Record<string, string> = {}
      let unheld: string | null = null
      for (const [prop, value] of Object.entries(raw)) {
        if (STRUCTURE.has(prop) || !Object.hasOwn(specs, prop)) continue
        if (specs[prop]!.action) continue
        if (
          isBinding(value) &&
          ((control && prop === control.value) ||
            (type === 'AgentPicker' && AGENT_CHOICE.has(prop)) ||
            (open && prop === 'open'))
        )
          bound[prop] = value['@path']
        const resolved = resolve(ctx, value, what)
        if (resolved !== undefined) props[prop] = resolved
        else if (control && prop === control.value && isBinding(value) && Object.hasOwn(EMPTY_VALUE, type))
          unheld = prop
      }
      if (unheld !== null) {
        const shown = EMPTY_VALUE[type]!
        props[unheld] = props[shown.default] !== undefined ? props[shown.default] : shown.empty
      }
      // Where each prop that is bound straight to the data reads it, for a layer that merges servers.
      let boundProps: Record<string, string> | null = null
      for (const [prop, value] of Object.entries(raw)) {
        if (prop !== 'text' && (STRUCTURE.has(prop) || !Object.hasOwn(specs, prop) || specs[prop]!.action)) continue
        const at = boundPath(ctx, value)
        if (at !== null) (boundProps ??= {})[prop] = at
      }
      if (boundProps) nextDrawn.set(instance, { bound: boundProps })

      // What the children are built inside: a board records its lanes, and a lane its cards.
      let inner: Owner = {}
      if (type === 'Board') inner = { board: { lanes: new Map(), cards: new Map() } }
      else if (type === 'Lane' && owner.board && typeof props.id === 'string') {
        const list = raw.children
        const record: LaneRecord = {
          list:
            isTemplate(list) && list.key !== POSITION_KEY && !list.key.startsWith('/')
              ? keyedPath(list.path, scope)
              : null,
          keyPath: isTemplate(list) ? list.key : null,
          count: isBinding(raw.count) ? keyedPath(raw.count['@path'], scope) : null,
          cards: [],
        }
        owner.board.lanes.set(props.id, record)
        inner = { board: owner.board, lane: { id: props.id, record } }
      } else if (type === 'BoardCard' && owner.board && owner.lane && typeof props.id === 'string') {
        owner.board.cards.set(props.id, { lane: owner.lane.id, key: owner.item ?? null })
        owner.lane.record.cards.push({ id: props.id, key: owner.item ?? null })
      }

      const change = control?.change ?? (type === 'AgentPicker' ? 'onChange' : (open?.change ?? null))
      for (const [prop, spec] of Object.entries(specs)) {
        const writes = prop === change && Object.keys(bound).length > 0 ? bound : undefined
        if (!spec.action || (raw[prop] === undefined && !writes)) continue
        if (control && writes && raw[prop] === undefined)
          nextDrawn.set(instance, { ...nextDrawn.get(instance), writesOnly: prop })
        props[prop] = callback(instance, prop, {
          componentId,
          type,
          prop,
          scope,
          ...(writes ? { writes } : {}),
          ...(raw[prop] === undefined ? {} : { action: raw[prop] }),
          ...(type === 'Board' && prop === 'onMove' && inner.board ? { board: inner.board } : {}),
          ...(type === 'Dialog' && prop === 'onConfirm' && bound.open ? { closes: bound.open } : {}),
        })
      }
      const edit = componentEditCallback(type)
      if (edit && isPlainObject(props[edit]))
        props.$edit = edits.get((props[edit] as { $callback: string }).$callback) ?? 0

      const effect = surfaceCheckEffect(type)
      if (effect && Array.isArray(raw['@checks'])) {
        const failing = raw['@checks'].find(
          (check) => isPlainObject(check) && !isTrue(resolve(ctx, check.condition, what)),
        ) as { message?: unknown } | undefined
        if (failing && effect === 'disabled') {
          props.disabled = true
          if (typeof failing.message === 'string' && Object.hasOwn(specs, 'tooltip') && props.tooltip === undefined)
            props.tooltip = failing.message
        }
        if (failing && effect === 'invalid') props.invalid = true
      }

      const children: unknown[] = []
      const content = surfaceContent(entry.children)
      if (content.text && raw.text !== undefined) {
        const text = resolve(ctx, raw.text, what)
        if (typeof text === 'string' || typeof text === 'number') children.push(String(text))
        else if (typeof text === 'boolean') children.push(String(text))
      }
      if (content.children && raw.children !== undefined) {
        const list = raw.children
        if (Array.isArray(list)) {
          for (const child of list)
            if (typeof child === 'string') {
              // An instance is the path of ids and item keys from the root, each one quoted, so that the
              // same component drawn in two items, or under two parents, is two instances.
              const built = node(child, scope, `${instance}/${JSON.stringify(child)}`, child, depth + 1, inner)
              if (built) children.push(built)
            }
        } else if (isTemplate(list)) {
          let base = '/'
          const listKeyed = keyedPath(list.path, scope)
          let items: unknown
          try {
            base = ctx.resolvePath(list.path)
            nextDrawn.set(instance, { ...nextDrawn.get(instance), list: base })
            items = current.dataModel.get(base)
          } catch (error) {
            // Paths are checked when a message is applied, so this only holds the line behind that check.
            warnings.add(`${what}: ${list.path} cannot be read (${faultText(error)}), so its items are left out`)
            items = undefined
          }
          if (items !== undefined && !Array.isArray(items)) warnings.add(`${what}: ${list.path} is not a list`)
          const seen = new Set<string>()
          let unkeyed = false
          // The key path is read once for the list, not once for each item. A relative one is walked in each
          // item; an absolute one, which names the same value for every item, is read from the root.
          const keySegments = list.key === POSITION_KEY ? [] : pathSegments(list.key)
          const keyFrom = list.key.startsWith('/') ? () => current.dataModel.get('/') : null
          ;(Array.isArray(items) ? items : []).forEach((item, index) => {
            // Every item is charged, a skipped one too, so many references to one long list are refused, and
            // reading its key is charged by the key path's segments.
            charge(1 + keySegments.length)
            const itemPath = `${base === '/' ? '' : base}/${index}`
            // `@index` keys by position: only A2UI translated from the basic catalogue, which names no key, uses it.
            // Any other key is a path in the item, read straight from the data: it is the cheapest read there is.
            const itemKey = list.key === POSITION_KEY ? index : valueAt(keyFrom ? keyFrom() : item, keySegments)
            if (typeof itemKey !== 'string' && typeof itemKey !== 'number') {
              unkeyed = true
              return
            }
            const keyText = String(itemKey)
            if (seen.has(keyText)) {
              warnings.add(
                `${what}: two items of ${list.path} share the key ${JSON.stringify(keyText.slice(0, 64))}; the second is left out`,
              )
              return
            }
            seen.add(keyText)
            // A key that is an absolute path names no item, so such an item cannot be found again by its key.
            const keyed =
              listKeyed && !list.key.startsWith('/') ? [...listKeyed, { keyPath: list.key, key: keyText }] : null
            // An item of a lane is a card, which a move may put in another lane: its step is noted, so that a write
            // inside it finds it wherever the worker's copy holds it. A list inside a card keeps the card's step.
            const card: CardStep | undefined =
              inner.lane && inner.board && keyed
                ? { board: inner.board, at: keyed.length - 1 }
                : list.path.startsWith('/')
                  ? undefined
                  : scope.card
            const itemScope: Scope = { path: itemPath, index, keyed, ...(card ? { card } : {}) }
            // The item is named by its key, so its callbacks and its edits follow it when the list is reordered.
            const built = node(
              list.componentId,
              itemScope,
              `${instance}[${JSON.stringify(keyText)}]`,
              keyText,
              depth + 1,
              { ...inner, item: keyText },
            )
            if (built) children.push(built)
          })
          if (unkeyed) warnings.add(`${what}: an item of ${list.path} has no ${list.key}, so it is left out`)
        }
      }
      return { type, key, props, children }
    }

    let raw: unknown
    try {
      raw = node('root', { path: '/', keyed: [] }, JSON.stringify('root'), 'root', 1, {})
    } catch (error) {
      // Nothing in a surface may throw into the window: a fault while drawing refuses the view.
      return {
        ok: false,
        error: error instanceof Refusal ? error.message : `The surface cannot be drawn: ${faultText(error)}`,
      }
    }
    ids = nextIds
    handlers = nextHandlers
    drawnNodes = nextDrawn
    for (const id of [...edits.keys()]) if (!handlers.has(id)) edits.delete(id)
    const checked = parseComponentTree(raw ?? null)
    if (!checked.ok) return checked
    return { ...checked, warnings: [...warnings, ...noted, ...checked.warnings] }
  }

  /** What went wrong with a press or an edit, shown with the view until the next message, and never thrown. */
  function note(warning: string): void {
    noted.add(warning)
    if (noted.size > MAX_NOTED) noted.delete(noted.values().next().value as string)
  }

  /**
   * Runs a callback's action: a function call runs here, and an event answers
   * the action message for the worker, which the caller sends once the action
   * is over. Null when nothing is to be sent.
   */
  function runAction(handler: Handler, args: readonly unknown[]): SurfaceActionMessage | null {
    const action = handler.action
    if (!surface || !isPlainObject(action)) return null
    const ctx = new DataContext(surface, handler.scope.path, handler.scope.index)
    // Activation is the window's to give, never the reader's: without it, a function that needs a press is refused.
    const userActivation = activated
    if (isPlainObject(action.functionCall)) {
      ctx.resolveAction(action, { userActivation })
      return null
    }
    if (!isPlainObject(action.event)) return null
    const resolved = ctx.resolveAction(action, { userActivation }) as unknown
    // An event that is invalid, or whose context failed, resolves to nothing; the A2UI reader has said why.
    if (!isPlainObject(resolved) || !isPlainObject(resolved.event) || typeof resolved.event.name !== 'string') {
      note(`The action of ${handler.type} ${handler.componentId} could not be resolved, so nothing was sent.`)
      return null
    }
    const event = resolved.event as { name: string; context?: Record<string, unknown>; userMessage?: unknown }
    const context = { ...event.context }
    // What the control itself reports (a Board's move, a Table's sort) arrives in the context as `$event`.
    if (args.length > 0) context.$event = args.length === 1 ? args[0] : [...args]
    const message: SurfaceActionMessage = {
      version: '1.0',
      action: {
        name: event.name,
        surfaceId: surface.id,
        sourceComponentId: handler.componentId,
        timestamp: new Date((options.now ?? Date.now)()).toISOString(),
        context,
        ...(typeof event.userMessage === 'string' ? { userMessage: event.userMessage } : {}),
      },
    }
    return message
  }

  /** Lets a pending edit go, and draws without it. */
  function dropEdit(number: number): void {
    const before = pending.length
    pending = pending.filter((edit) => edit.number !== number)
    if (pending.length !== before) redraw([])
  }

  return {
    apply(messages) {
      const list = Array.isArray(messages) ? messages : [messages]
      let applied = 0
      for (const message of list) {
        noted.clear()
        let result: Transaction
        try {
          result = applyTransaction([message])
          if (result.ok) redraw(result.written)
        } catch (error) {
          // Every message is the worker's, so nothing in one may throw into the window: a fault is a refusal.
          result = { ok: false, error: `The message could not be read: ${faultText(error)}` }
        }
        if (!result.ok) {
          if (applied > 0) changed()
          return result
        }
        applied += 1
      }
      if (applied > 0) changed()
      return { ok: true }
    },
    receive(down) {
      const envelope: unknown = down
      if (
        !isPlainObject(envelope) ||
        typeof envelope.surface !== 'string' ||
        !Number.isSafeInteger(envelope.revision) ||
        !Number.isSafeInteger(envelope.appliedEdit)
      )
        return {
          ok: false,
          error:
            'A message for a surface names its surface, its revision and the last action that the worker answered.',
        }
      const messages = envelope.messages
      if (messages !== undefined && (!Array.isArray(messages) || messages.length > SURFACE_ENVELOPE_MAX_MESSAGES))
        return {
          ok: false,
          error: `An envelope carries its messages in a list of at most ${SURFACE_ENVELOPE_MAX_MESSAGES}.`,
        }
      const list: readonly unknown[] = messages ?? []
      const opening: unknown = list[0]
      const creates = isPlainObject(opening) && isPlainObject(opening.createSurface)
      const named = creates ? (opening.createSurface as Record<string, unknown>).surfaceId : surface?.id
      if (named !== envelope.surface)
        return {
          ok: false,
          error: `This message is for the surface ${JSON.stringify(envelope.surface.slice(0, 200))}, which this reader does not hold.`,
        }
      if (!creates && (envelope.revision as number) < revision)
        return {
          ok: false,
          error: `This message is for revision ${envelope.revision as number}, older than the surface's ${revision}: it arrived out of order.`,
        }
      // The answer is to an action that this viewer sent, and never goes back. A snapshot starts the numbers again.
      const applied = envelope.appliedEdit as number
      const floor = creates ? 0 : answered
      const ceiling = creates ? 0 : lastEdit
      if (applied < floor || applied > ceiling)
        return {
          ok: false,
          error:
            applied > ceiling
              ? `This message answers action ${applied}, and this viewer has sent ${ceiling === 0 ? 'none' : `actions up to ${ceiling}`}.`
              : `This message answers action ${applied}, and the worker has already answered actions up to ${floor}.`,
        }
      let written: readonly string[] = []
      let failure: string | null = null
      // What went wrong with presses is shown until the next envelope.
      noted.clear()
      if (list.length > 0) {
        let result: Transaction
        try {
          result = applyTransaction(list)
        } catch (error) {
          // Every message is the worker's, so nothing in one may throw into the window: a fault is a refusal.
          result = { ok: false, error: `The message could not be read: ${faultText(error)}` }
        }
        if (result.ok) written = result.written
        else failure = result.error
      }
      // A refused snapshot started nothing over, so its answer, which counts from a fresh start, is not taken.
      if (failure !== null && creates) {
        changed()
        return { ok: false, error: failure }
      }
      // A refused envelope still answers this viewer's actions: otherwise a refused move would stay drawn, and
      // its sentence would be lost. Its revision is not taken, since its messages were not.
      if (failure === null) revision = envelope.revision as number
      // A refusal is shown once: only by the envelope that answers its action first.
      const first = applied > answered
      answered = applied
      const before = pending.length
      pending = pending.filter((edit) => edit.number > applied)
      // What is drawn is made again once for the whole envelope.
      if (written.length > 0 || pending.length !== before) redraw(written)
      changed()
      const refused = envelope.refused
      const sentence = first && typeof refused === 'string' && refused.length > 0 ? refused.slice(0, 1000) : null
      const answer = sentence === null ? {} : { refused: sentence }
      return failure === null ? { ok: true, ...answer } : { ok: false, error: failure, ...answer }
    },
    view() {
      cached ??= build()
      return cached
    },
    dispatch(id, args, extra) {
      // A handler's scope is the index its item had when it was drawn. After a message, the items may have moved,
      // so the handlers are built again first: a callback is named by its item's key, so it finds its item.
      cached ??= build()
      if (!cached.ok) return
      const handler = handlers.get(id)
      if (!handler || !surface) return
      if (handler.writes) {
        const ctx = new DataContext(surface, handler.scope.path, handler.scope.index)
        const value = editedValue(handler.type, args)
        for (const [prop, path] of Object.entries(handler.writes)) {
          // An AgentPicker's choice is three values; any other control's edit is its one value.
          const next = handler.type === 'AgentPicker' ? (isPlainObject(value) ? value[prop] : undefined) : value
          try {
            writeLocal(ctx.resolvePath(path), next, handler.scope)
          } catch (error) {
            note(
              `The edit of ${handler.type} ${handler.componentId} could not be written to ${path}: ${faultText(error)}`,
            )
          }
        }
      }
      // The edit is answered even when it could not be written, so the window does not wait on it.
      if (extra?.edit !== undefined) edits.set(id, Math.max(edits.get(id) ?? 0, extra.edit))
      acting = true
      actingScope = handler.scope
      activated = extra?.gesture === true && isGesturePress(handler)
      budget = { left: SURFACE_DRAW_BUDGET }
      let up: SurfaceUp | null = null
      let drawnAhead: number | null = null
      try {
        // Every action goes to the worker with the next number, which the worker answers, applied or refused.
        // A board's move is also drawn at once, as a pending edit under that number, unless it cannot be: a static
        // card, or a move past the cap, is drawn where the data says.
        const number = lastEdit + 1
        // A board's move goes with the card that it lands before, which is what the reader replays.
        const reported =
          handler.board && args.length > 0 ? [withNeighbour(handler.board, args[0]), ...args.slice(1)] : args
        const move =
          handler.board && isPlainObject(handler.action) && isPlainObject(handler.action.event)
            ? boardMoveEdit(handler.board, reported[0])
            : null
        // The new move is made over what is drawn, where the moves before it already are.
        const edit = move && { number, run: move }
        const ahead = edit !== null && pending.length < MAX_PENDING_EDITS && drawEdit(edit)
        if (ahead) {
          pending.push(edit)
          drawnAhead = number
        }
        const message = runAction(handler, reported)
        if (message && surface) {
          up = { surface: surface.id, revision, edit: number, message }
          lastEdit = number
        }
        // A Dialog's confirm goes to the worker and closes the dialog here at once.
        if (handler.closes && surface)
          writeLocal(
            new DataContext(surface, handler.scope.path, handler.scope.index).resolvePath(handler.closes),
            false,
            handler.scope,
          )
        if (budget.left < 0) note(`The action of ${handler.type} ${handler.componentId} ${OVER_BUDGET}.`)
      } catch (error) {
        note(`The action of ${handler.type} ${handler.componentId} failed: ${faultText(error)}`)
      } finally {
        acting = false
        actingScope = null
        activated = false
        budget = null
      }
      // A change drawn ahead for an action that is not going is let go.
      if (drawnAhead !== null && !up) dropEdit(drawnAhead)
      // The action goes only now, once the reader is out of it: a host that answers at once, from inside `send`,
      // finds the reader as it is between actions.
      if (up)
        try {
          options.send(up)
        } catch (error) {
          // The number is used up, since the worker may have seen it; the change drawn ahead is let go, so that it
          // does not wait for an answer that will not come.
          note(`The action of ${handler.type} ${handler.componentId} could not be sent: ${faultText(error)}`)
          dropEdit(up.edit)
        }
      changed()
    },
    act(name, context, write) {
      if (!surface) return
      if (write)
        try {
          writeLocal(write.path, write.value, null)
        } catch (error) {
          note(`The ${name} could not be written to ${write.path}: ${faultText(error)}`)
        }
      const number = lastEdit + 1
      const up: SurfaceUp = {
        surface: surface.id,
        revision,
        edit: number,
        message: {
          version: '1.0',
          action: {
            name,
            surfaceId: surface.id,
            sourceComponentId: 'nav',
            timestamp: new Date((options.now ?? Date.now)()).toISOString(),
            context,
          },
        },
      }
      lastEdit = number
      try {
        options.send(up)
      } catch (error) {
        note(`The ${name} could not be sent: ${faultText(error)}`)
      }
      changed()
    },
    read(path = '/') {
      try {
        return surface?.dataModel.get(path)
      } catch {
        return undefined
      }
    },
    drawn() {
      cached ??= build()
      return drawnNodes
    },
    layout() {
      if (!surface) return ''
      layoutPrint ??= layoutFingerprint(surface)
      return layoutPrint
    },
    get surfaceId() {
      return surface?.id ?? null
    },
    get revision() {
      return revision
    },
    get pendingEdits() {
      return pending.map((edit) => edit.number)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      listeners.clear()
      processor.dispose()
      surface = null
      confirmed = null
      pending = []
      touched = new Set()
    },
  }
}

class Refusal extends Error {}

/**
 * A fingerprint of a surface's components: each one's id, type and props as
 * the worker sent them, in the order of their ids, hashed (FNV-1a, 32 bits).
 * Two servers that run the same layout give the same fingerprint.
 */
function layoutFingerprint(surface: SurfaceModel): string {
  const entries = [...surface.componentsModel.entries]
    .map(([id, model]) => [id, model.type, model.properties] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  let text: string
  try {
    text = JSON.stringify(entries)
  } catch {
    return 'unreadable'
  }
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${hash.toString(16)}.${entries.length}`
}

/**
 * How much work one view, or one action, may take. A component, an item of a
 * template (a skipped one too), each value in an expression, each function
 * call and each item of its arguments costs one, and the format and check
 * functions charge for the text they read. A surface within the limits of
 * components and of message size needs far less than this.
 */
export const SURFACE_DRAW_BUDGET = 500_000

const OVER_BUDGET = `needs more work to draw than BuildDog allows (${SURFACE_DRAW_BUDGET} steps)`

/** The value at a path's segments below a value, or undefined. Only own keys are read. */
function valueAt(value: unknown, segments: readonly string[]): unknown {
  let at = value
  for (const segment of segments) {
    if (Array.isArray(at)) at = /^(?:0|[1-9]\d*)$/u.test(segment) ? at[Number(segment)] : undefined
    else if (isPlainObject(at)) at = Object.hasOwn(at, segment) ? at[segment] : undefined
    else return undefined
  }
  return at
}

const expressionCosts = new WeakMap<object, number>()

/** The number of values in an expression, counted once for each object that holds it. */
function expressionCost(value: unknown): number {
  if (value === null || typeof value !== 'object') return 1
  const known = expressionCosts.get(value)
  if (known !== undefined) return known
  let cost = 0
  const pending: unknown[] = [value]
  for (let next = pending.pop(); next !== undefined || pending.length > 0; next = pending.pop()) {
    cost += 1
    if (next === null || typeof next !== 'object') continue
    // A binding is charged by its path's segments, since resolving it walks each one.
    const path = (next as Record<string, unknown>)['@path']
    if (typeof path === 'string') cost += pathSegments(path).length
    for (const each of Object.values(next)) pending.push(each)
  }
  expressionCosts.set(value, cost)
  return cost
}

/** What a call costs: itself, the items of its list arguments, and its text arguments by length. */
function callCost(args: Record<string, unknown>): number {
  let cost = 1
  for (const value of Object.values(args)) {
    if (Array.isArray(value)) cost += value.length
    else if (typeof value === 'string') cost += value.length >> 6
  }
  return cost
}

/** How many warnings from presses and edits are kept. */
const MAX_NOTED = 20

/** What went wrong, as text, for any thrown value: one that is not an Error is not asked to describe itself. */
function faultText(error: unknown): string {
  return error instanceof Error ? error.message : 'it is malformed'
}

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
// Not built yet, with the seam for each:
// - Revisions and numbered edits: a server update is applied as it comes
//   (`applyOne`), so a late one overwrites a local edit; a pending edit would
//   be replayed there.
// - A board's local move: `onMove` goes to the worker as an event, and the
//   card is drawn where the data says (`dispatch`).
// - Overlays' open state as the view's own data: a Dialog's or a Drawer's
//   `open` and `onClose` are drawn as any bound prop and action are.

import { Catalog, DataContext, MessageProcessor, RELAXED_VALIDATION, type SurfaceModel } from '@a2ui/web_core'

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
  surfaceCheckEffect,
  surfaceContent,
  treePropName,
} from '../../extension-sdk/src/components/surface-catalog.js'
import { parseComponentTree, type ComponentTreeResult } from '../../extension-sdk/src/components/tree.js'
import { createSurfaceFunctions, type FunctionHost, type FunctionScope } from './functions.js'
import {
  POSITION_KEY,
  isActingFunction,
  pathSegments,
  readSurfaceMessage,
  type SurfaceActionMessage,
  type SurfaceApplied,
} from './messages.js'

export type SurfaceReaderOptions = {
  /** Where an event goes: to the extension's worker. */
  onAction(message: SurfaceActionMessage): void
  /** Opens an https, http or mailto address, after a press (`openUrl`). */
  openUrl?(url: string): void
  /** The viewer's language, for the format functions. English by default. */
  locale?: string
  /** The time zone that `formatDate` shows; the machine's own when absent. */
  timeZone?: string
  /** The clock that stamps an action; `Date.now` by default. */
  now?(): number
}

/** The tree to draw, checked by the catalogue's checker, with what the reader itself warns of. */
export type SurfaceView = ComponentTreeResult

export type SurfaceReader = {
  /** Applies one message from the worker, or a list of them in order, stopping at the first that is refused. */
  apply(messages: unknown): SurfaceApplied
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
  /** The value at a path of the viewer's copy of the data model. */
  read(path?: string): unknown
  /** The surface the reader holds, if any. */
  readonly surfaceId: string | null
  /** Called after anything that changes the view. Answers a function that stops it. */
  subscribe(listener: () => void): () => void
  dispose(): void
}

type Scope = { path: string; index?: number }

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

/** A function's view of the data from where it is called. */
function functionScope(context: DataContext, spend: (cost: number) => boolean): FunctionScope {
  return {
    spend,
    resolvePath: (path) => context.resolvePath(path),
    read: (path) => context.dataModel.get(path),
    write: (path, value) => {
      context.dataModel.set(context.resolvePath(path), value, true)
    },
    remove: (path) => {
      context.dataModel.delete(context.resolvePath(path))
    },
    resolve: (value) => context.resolveDynamicValue(value),
  }
}

/** The value that an edit callback carries, as the bound value prop holds it. */
function editedValue(type: string, arg: unknown): unknown {
  if (type === 'Table') return isPlainObject(arg) ? arg.keys : undefined
  if (type === 'Tree') return isPlainObject(arg) ? arg.key : undefined
  return arg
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
      return implementations[api.name]!(args, functionScope(context, spend))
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

  let surface: SurfaceModel | null = null
  let cached: SurfaceView | null = null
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

  function applyOne(raw: unknown): SurfaceApplied {
    const read = readSurfaceMessage(raw)
    if (!read.ok) return read
    const { kind, body } = read
    const id = body.surfaceId as string
    if (kind !== 'createSurface' && surface?.id !== id)
      return {
        ok: false,
        error: `There is no surface ${JSON.stringify(id.slice(0, 200))} to apply a ${kind} message to.`,
      }
    if (kind === 'createSurface' && surface && surface.id !== id)
      return { ok: false, error: 'This reader already holds another surface; one reader holds one surface.' }
    // A new surface counts only its own components; an update counts those it adds to the ones held.
    if ((kind === 'createSurface' || kind === 'updateComponents') && Array.isArray(body.components)) {
      const held = kind === 'updateComponents' && surface ? surface.componentsModel : null
      const added = new Set<string>()
      for (const each of body.components)
        if (isPlainObject(each) && typeof each.id === 'string' && !held?.has(each.id)) added.add(each.id)
      if ((held?.size ?? 0) + added.size > COMPONENT_LIMITS.maxNodes)
        return { ok: false, error: `A surface holds at most ${COMPONENT_LIMITS.maxNodes} components.` }
    }
    const refused = (error: unknown): SurfaceApplied => ({
      ok: false,
      error: `The ${kind} message was refused: ${faultText(error)}`,
    })
    if (kind === 'createSurface') {
      // A surface created again (a viewer that subscribes anew) starts over, but only once the new one is
      // accepted: it is built apart, and a refusal leaves the surface on screen and its local writes as they were.
      const candidate = makeProcessor()
      try {
        candidate.processMessages(raw as never)
      } catch (error) {
        candidate.dispose()
        return refused(error)
      }
      processor.dispose()
      processor = candidate
      surface = (processor.model.getSurface(id) as SurfaceModel | undefined) ?? null
      return { ok: true }
    }
    try {
      // Revisions and numbered edits will be applied here: a pending local edit replayed over the server's update.
      processor.processMessages(raw as never)
    } catch (error) {
      return refused(error)
    }
    if (kind === 'deleteSurface') {
      surface = null
      ids = new Map()
      handlers = new Map()
      edits.clear()
    } else surface = (processor.model.getSurface(id) as SurfaceModel | undefined) ?? null
    return { ok: true }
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
    if (!current || !current.componentsModel.has('root')) return { ok: true, tree: null, nodes: 0, warnings: [] }
    const warnings = new Set<string>()
    const nextIds = new Map<string, string>()
    const nextHandlers = new Map<string, Handler>()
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

    const node = (componentId: string, scope: Scope, instance: string, key: string, depth: number): unknown => {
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
      const bound: Record<string, string> = {}
      for (const [prop, value] of Object.entries(raw)) {
        if (STRUCTURE.has(prop) || !Object.hasOwn(specs, prop)) continue
        if (specs[prop]!.action) continue
        if (
          isBinding(value) &&
          ((control && prop === control.value) || (type === 'AgentPicker' && AGENT_CHOICE.has(prop)))
        )
          bound[prop] = value['@path']
        const resolved = resolve(ctx, value, what)
        if (resolved !== undefined) props[prop] = resolved
      }
      const change = control?.change ?? (type === 'AgentPicker' ? 'onChange' : null)
      for (const [prop, spec] of Object.entries(specs)) {
        const writes = prop === change && Object.keys(bound).length > 0 ? bound : undefined
        if (!spec.action || (raw[prop] === undefined && !writes)) continue
        props[prop] = callback(instance, prop, {
          componentId,
          type,
          prop,
          scope,
          ...(writes ? { writes } : {}),
          ...(raw[prop] === undefined ? {} : { action: raw[prop] }),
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
              const built = node(child, scope, `${instance}/${JSON.stringify(child)}`, child, depth + 1)
              if (built) children.push(built)
            }
        } else if (isTemplate(list)) {
          let base = '/'
          let items: unknown
          try {
            base = ctx.resolvePath(list.path)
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
            const itemScope = { path: `${base === '/' ? '' : base}/${index}`, index }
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
            // The item is named by its key, so its callbacks and its edits follow it when the list is reordered.
            const built = node(
              list.componentId,
              itemScope,
              `${instance}[${JSON.stringify(keyText)}]`,
              keyText,
              depth + 1,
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
      raw = node('root', { path: '/' }, JSON.stringify('root'), 'root', 1)
    } catch (error) {
      // Nothing in a surface may throw into the window: a fault while drawing refuses the view.
      return {
        ok: false,
        error: error instanceof Refusal ? error.message : `The surface cannot be drawn: ${faultText(error)}`,
      }
    }
    ids = nextIds
    handlers = nextHandlers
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

  function runAction(handler: Handler, args: readonly unknown[]): void {
    const action = handler.action
    if (!surface || !isPlainObject(action)) return
    const ctx = new DataContext(surface, handler.scope.path, handler.scope.index)
    // Activation is the window's to give, never the reader's: without it, a function that needs a press is refused.
    const userActivation = activated
    if (isPlainObject(action.functionCall)) {
      ctx.resolveAction(action, { userActivation })
      return
    }
    if (!isPlainObject(action.event)) return
    const resolved = ctx.resolveAction(action, { userActivation }) as unknown
    // An event that is invalid, or whose context failed, resolves to nothing; the A2UI reader has said why.
    if (!isPlainObject(resolved) || !isPlainObject(resolved.event) || typeof resolved.event.name !== 'string') {
      note(`The action of ${handler.type} ${handler.componentId} could not be resolved, so nothing was sent.`)
      return
    }
    const event = resolved.event as { name: string; context?: Record<string, unknown>; userMessage?: unknown }
    const context = { ...event.context }
    // What the control itself reports (a Board's move, a Table's sort) arrives in the context as `$event`.
    if (args.length > 0) context.$event = args.length === 1 ? args[0] : [...args]
    options.onAction({
      version: '1.0',
      action: {
        name: event.name,
        surfaceId: surface.id,
        sourceComponentId: handler.componentId,
        timestamp: new Date((options.now ?? Date.now)()).toISOString(),
        context,
        ...(typeof event.userMessage === 'string' ? { userMessage: event.userMessage } : {}),
      },
    })
  }

  return {
    apply(messages) {
      const list = Array.isArray(messages) ? messages : [messages]
      let applied = 0
      for (const message of list) {
        noted.clear()
        let result: SurfaceApplied
        try {
          result = applyOne(message)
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
        const value = editedValue(handler.type, args[0])
        for (const [prop, path] of Object.entries(handler.writes)) {
          // An AgentPicker's choice is three values; any other control's edit is its one value.
          const next = handler.type === 'AgentPicker' ? (isPlainObject(value) ? value[prop] : undefined) : value
          try {
            const target = ctx.resolvePath(path)
            if (next === undefined) surface.dataModel.delete(target)
            else surface.dataModel.set(target, next, true)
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
      activated = extra?.gesture === true && isGesturePress(handler)
      budget = { left: SURFACE_DRAW_BUDGET }
      try {
        runAction(handler, args)
        if (budget.left < 0) note(`The action of ${handler.type} ${handler.componentId} ${OVER_BUDGET}.`)
      } catch (error) {
        note(`The action of ${handler.type} ${handler.componentId} failed: ${faultText(error)}`)
      } finally {
        acting = false
        activated = false
        budget = null
        changed()
      }
    },
    read(path = '/') {
      return surface?.dataModel.get(path)
    },
    get surfaceId() {
      return surface?.id ?? null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      listeners.clear()
      processor.dispose()
      surface = null
    },
  }
}

class Refusal extends Error {}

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

// A panel's layout, written in the worker: a tree of catalogue components
// made with the builder functions (components.ts, generated from the
// catalogue) or with JSX for the same builders (jsx-runtime.ts), turned into
// the flat list of A2UI 1.0 components that a surface sends once.
//
//   const layout = Stack({ gap: 'md', children: [
//     Heading({ text: bind('/title') }),
//     List({ label: 'Tasks', children: each('/tasks', 'id', ListItem({
//       title: bind('title'),
//       onPress: action('task.open', { context: { id: bind('id') } }),
//     })) }),
//   ] })
//
// Values are given as themselves, bound to the data with `bind`, or computed
// on the client with `call`. A press is a named action for the worker
// (`action`), or one of the client functions that change only the viewer's
// own data (`set`, `toggle`, `clear`): never a closure, since no code of the
// extension runs in a client.
//
// Every component gets an id derived from where it stands (`root`,
// `root_0`, `root_0_item`), or the `id` the author gives it, so that the
// same layout sent again replaces the same components. The whole layout is
// checked against the catalogue as it is turned into components, and an
// error names the component: a prop that the component does not take, a
// value it refuses, a child it cannot hold, a function with side effects
// outside an action, a path that cannot resolve, and the limits.
//
// Plain TypeScript with no dependencies: it runs in the worker.

import {
  COMPONENT_CATALOG,
  COMPONENT_COMMON_PROPS,
  COMPONENT_LIMITS,
  componentProblem,
  isComponentName,
  type ComponentName,
  type JsonSchema,
  type PropSpec,
} from '../components/catalog.js'
import {
  SURFACE_FUNCTIONS,
  SURFACE_VIEW_PATH,
  SURFACE_VIEW_STATE,
  componentsCatalogDocument,
  surfaceCheckEffect,
  treePropName,
} from '../components/surface-catalog.js'
import type {
  SurfaceAction,
  SurfaceCheck,
  SurfaceComponent,
  SurfaceDataBinding,
  SurfaceFunctionCall,
  SurfaceTemplate,
} from '../components/types.js'
import { jsonValueProblem, type JsonValue } from '../json-value.js'
import type { SurfaceFunctionArgs } from './components.js'
import { fitsSurfaceLimits, kib, measureSurfaceValue, SURFACE_MESSAGE_SIZE_LIMITS } from './measure.js'
import { parsePointer, pointerProblem } from './model.js'

// ── What an author writes ───────────────────────────────────────────────────

/** A value given as itself, read from the data with `bind`, or computed on the client with `call`. */
export type Dynamic<T> = T | SurfaceDataBinding | SurfaceFunctionCall

/** What a press does: a named action for the worker, or a client function (`set`, `toggle`, `clear`, `openUrl`, `openChat`, `openFile`, `quoteInChat`). */
export type SurfaceActionInput = SurfaceAction | SurfaceFunctionCall

/** A check on a Button, IconButton, MenuItem, Input, Textarea or DateTimeInput: a failing one disables or marks it. */
export type SurfaceCheckInput = { condition: SurfaceDataBinding | SurfaceFunctionCall; message?: string }

/** One component of a layout, made by a builder. Opaque: the layout reads it. */
export type SurfaceNode = { readonly kind: 'node'; readonly component: ComponentName }

/** A list drawn from an array in the data, made by `each`. */
export type SurfaceEach = {
  readonly kind: 'each'
  readonly path: string
  readonly key: string
  readonly item: SurfaceNode
}

/** What a component that holds components takes as its children. */
export type SurfaceChildren = SurfaceNode | SurfaceEach | SurfaceChildList
type SurfaceChildList = ReadonlyArray<SurfaceNode | SurfaceEach | SurfaceChildList | null | undefined | boolean>

/** What a component that holds text takes: text, a number, a binding or a call. */
export type SurfaceTextContent = Dynamic<string> | number | SurfaceTextList
type SurfaceTextList = ReadonlyArray<
  string | number | SurfaceDataBinding | SurfaceFunctionCall | SurfaceTextList | null | undefined | boolean
>

/** What Text, Heading and BoardCard take: their text first, then the components they hold. */
export type SurfaceMixedContent = SurfaceTextContent | SurfaceChildren | SurfaceMixedList
type SurfaceMixedList = ReadonlyArray<
  | string
  | number
  | SurfaceDataBinding
  | SurfaceFunctionCall
  | SurfaceNode
  | SurfaceEach
  | SurfaceMixedList
  | null
  | undefined
  | boolean
>

/** Props that every component takes: its own `id` in the surface, when the derived one will not do, and `visible`. */
export type SurfaceCommonProps = {
  /** The component's id in the surface. Derived from where it stands when left out; give one to name it in tests. */
  id?: string
  /** False: the component is not drawn, and neither is anything it holds. */
  visible?: Dynamic<boolean>
}

/** Props of the components that take checks. */
export type SurfaceCheckableProps = { checks?: readonly SurfaceCheckInput[] }

/** A builder: one component of the catalogue, made from its props. */
export type SurfaceBuilder<P> = ((props: P) => SurfaceNode) & { readonly component: ComponentName }

const nodes = new WeakMap<object, { component: ComponentName; props: Readonly<Record<string, unknown>> }>()
const eaches = new WeakSet<object>()

/** The builder of one component. The generated builders (components.ts) are made with it. */
export function component<P>(name: ComponentName): SurfaceBuilder<P> {
  const build = (props: P): SurfaceNode => {
    if (props !== undefined && (props === null || typeof props !== 'object' || Array.isArray(props)))
      throw new TypeError(`${name} takes its props as an object.`)
    const node: SurfaceNode = Object.freeze({ kind: 'node', component: name })
    nodes.set(node, { component: name, props: Object.freeze({ ...(props as Record<string, unknown> | undefined) }) })
    return node
  }
  return Object.assign(build, { component: name })
}

/** Whether a value is a component made by a builder. */
function isSurfaceNode(value: unknown): value is SurfaceNode {
  return typeof value === 'object' && value !== null && nodes.has(value)
}

function isEach(value: unknown): value is SurfaceEach {
  return typeof value === 'object' && value !== null && eaches.has(value)
}

/**
 * A binding: the value at a JSON Pointer in the surface's data. A path with a
 * leading `/` is from the data's root; one without is relative to the item of
 * the template that the component is drawn in.
 */
export function bind(path: string): SurfaceDataBinding {
  return { '@path': path }
}

/** A call of one of the catalogue's functions, run by the client that draws the surface. */
export function call<N extends keyof SurfaceFunctionArgs>(name: N, args: SurfaceFunctionArgs[N]): SurfaceFunctionCall {
  return { '@call': name, args: args as Record<string, unknown> }
}

/**
 * A named action for the worker: what the panel's handler for `name` hears,
 * with its context resolved against the data where it was pressed. Give the
 * context the values the handler needs, usually bound: `{ id: bind('id') }`.
 */
export function action(
  name: string,
  options: { context?: Record<string, Dynamic<JsonValue>>; userMessage?: Dynamic<string> } = {},
): SurfaceAction {
  return {
    event: {
      name,
      ...(options.context === undefined ? {} : { context: options.context }),
      ...(options.userMessage === undefined ? {} : { userMessage: options.userMessage }),
    },
  }
}

/** A press that writes a value into the viewer's own data, at once, sending nothing. */
export function set(path: string, value: Dynamic<JsonValue>): SurfaceAction {
  return { functionCall: { '@call': 'set', args: { path, value } } }
}

/** A press that flips a boolean in the viewer's own data; a missing value becomes true. */
export function toggle(path: string): SurfaceAction {
  return { functionCall: { '@call': 'toggle', args: { path } } }
}

/** A press that removes a value from the viewer's own data. */
export function clear(path: string): SurfaceAction {
  return { functionCall: { '@call': 'clear', args: { path } } }
}

/**
 * A list drawn from the array at `path`: `item` once for each of its items,
 * with paths inside it relative to the item. `key` is a path, relative to the
 * item, whose value (a string or a number) names the item, so that an item
 * keeps its own state when the list is reordered.
 */
export function each(path: string | SurfaceDataBinding, key: string, item: SurfaceNode): SurfaceEach {
  const made: SurfaceEach = Object.freeze({
    kind: 'each',
    path: typeof path === 'string' ? path : path['@path'],
    key,
    item,
  })
  eaches.add(made)
  return made
}

// ── The catalogue in its data form ──────────────────────────────────────────

type FormProp = { action: boolean; required: boolean; spec: PropSpec | undefined }
type Form = {
  props: ReadonlyMap<string, FormProp>
  text: boolean
  children: boolean
  allowedChildren: readonly string[] | undefined
  allowedParents: readonly string[] | undefined
  checks: boolean
}

let forms: ReadonlyMap<string, Form> | null = null

/** Each component as the catalogue's A2UI document defines it: the props that a surface writes. */
function formOf(name: ComponentName): Form {
  if (!forms) {
    const document = componentsCatalogDocument() as { components: Record<string, JsonSchema> }
    const made = new Map<string, Form>()
    for (const [component, definition] of Object.entries(document.components)) {
      const parts = definition.allOf as JsonSchema[]
      const own = parts.at(-1) as { properties: Record<string, JsonSchema>; required?: string[] }
      const props = new Map<string, FormProp>()
      const specs = COMPONENT_CATALOG[component as ComponentName].props as Record<string, PropSpec>
      for (const [prop, schema] of Object.entries(own.properties)) {
        if (prop === 'component' || prop === 'text' || prop === 'children') continue
        // A Lane's `laneId` is its `id` in the tree form, where the catalogue describes it.
        const tree = treePropName(component, prop) ?? prop
        props.set(prop, {
          action: typeof schema.$ref === 'string' && schema.$ref.endsWith('/Action'),
          required: own.required?.includes(prop) ?? false,
          spec: Object.hasOwn(specs, tree) ? specs[tree] : COMPONENT_COMMON_PROPS[tree],
        })
      }
      made.set(component, {
        props,
        text: Object.hasOwn(own.properties, 'text'),
        children: Object.hasOwn(own.properties, 'children'),
        allowedChildren: definition.allowedChildren as string[] | undefined,
        allowedParents: definition.allowedParents as string[] | undefined,
        checks: surfaceCheckEffect(component) !== null,
      })
    }
    forms = made
  }
  return forms.get(name)!
}

// ── Turning a layout into components ────────────────────────────────────────

/** A layout that the catalogue or the limits refuse: the message names the component. */
export class SurfaceLayoutError extends Error {
  /** The id of the component that is wrong, when one is. */
  readonly componentId: string | undefined
  constructor(message: string, componentId?: string) {
    super(message)
    this.name = 'SurfaceLayoutError'
    this.componentId = componentId
  }
}

/** A layout turned into the components that a surface sends. */
export type SurfaceLayout = {
  /** The flat list, `root` first. */
  readonly components: readonly SurfaceComponent[]
  /**
   * The names of the actions that the layout sends to the worker, each with
   * the first component that sends it: `"task.add"` and `Button "root_2"`.
   */
  readonly events: ReadonlyMap<string, string>
}

/**
 * What an explicit component id may be: an identifier, since the A2UI reader
 * takes only a UAX #31 identifier as an id. This is its ASCII part.
 */
const COMPONENT_ID = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u
/** What an action's name may be. */
const ACTION_NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/u
/** The longest pattern that `regex` takes, in code points. */
const MAX_PATTERN_LENGTH = 256

type Place = {
  id: string
  /** The component's name and id, for a message. */
  what: string
  /** Whether a relative path resolves here: the component is drawn in a template. */
  inTemplate: boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isBinding(value: unknown): value is SurfaceDataBinding {
  return isPlainObject(value) && Object.keys(value).length === 1 && Object.hasOwn(value, '@path')
}

function isCall(value: unknown): value is SurfaceFunctionCall {
  return isPlainObject(value) && Object.hasOwn(value, '@call')
}

/** Whether a function changes something (the viewer's data, or what the person sees) and returns nothing. */
function hasSideEffects(name: string): boolean {
  return Object.hasOwn(SURFACE_FUNCTIONS, name) && SURFACE_FUNCTIONS[name]!.returnType === 'void'
}

function fail(place: Place, message: string): never {
  throw new SurfaceLayoutError(`${place.what}: ${message}`, place.id)
}

function checkPath(place: Place, path: unknown, where: string): void {
  if (typeof path !== 'string') fail(place, `${where} takes a path as a string.`)
  const keys = parsePointer(path.startsWith('/') ? path : `/${path}`)
  const problem = keys ? pointerProblem(keys, path) : null
  if (problem) fail(place, `${where}: ${problem}`)
  if (path.startsWith('/') || path === '') return
  if (!place.inTemplate)
    fail(
      place,
      `${where} is the relative path "${path}", which is relative to a template's item, and this component is not drawn in a template; start it with "/".`,
    )
}

/** Checks a value given as itself, bound or computed: `allowAction` for the one place a side effect may run. */
function checkDynamic(place: Place, value: unknown, where: string): void {
  if (isBinding(value)) return checkPath(place, value['@path'], `${where}'s binding`)
  if (isCall(value)) return checkCall(place, value, where, false)
  if (value === undefined) return
  const problem = jsonValueProblem(value, where)
  if (problem) fail(place, `${problem}.`)
  // A literal object or list may hold bindings and calls of its own, as A2UI resolves them.
  if (Array.isArray(value)) value.forEach((each, index) => checkNested(place, each, `${where}[${index}]`))
  else if (isPlainObject(value))
    for (const [key, each] of Object.entries(value)) checkNested(place, each, `${where}.${key}`)
}

function checkNested(place: Place, value: unknown, where: string): void {
  if (isBinding(value) || isCall(value)) checkDynamic(place, value, where)
  else if (Array.isArray(value)) value.forEach((each, index) => checkNested(place, each, `${where}[${index}]`))
  else if (isPlainObject(value))
    for (const [key, each] of Object.entries(value)) checkNested(place, each, `${where}.${key}`)
}

function checkCall(place: Place, value: SurfaceFunctionCall, where: string, asAction: boolean): void {
  const name = value['@call']
  if (typeof name !== 'string' || !Object.hasOwn(SURFACE_FUNCTIONS, name))
    fail(place, `${where} calls ${JSON.stringify(name)}, which the catalogue does not have.`)
  if (hasSideEffects(name) && !asAction)
    fail(
      place,
      `${where} calls ${name}, which changes something and so runs only as a press: give it to an action prop such as onPress.`,
    )
  const entry = SURFACE_FUNCTIONS[name]!
  const args = value.args ?? {}
  if (!isPlainObject(args)) fail(place, `${where}: ${name} takes its arguments as an object.`)
  for (const arg of Object.keys(args))
    if (!Object.hasOwn(entry.args, arg))
      fail(place, `${where}: ${name} takes no argument "${arg}"; it takes ${Object.keys(entry.args).join(', ')}.`)
  for (const arg of entry.required)
    if (args[arg] === undefined) fail(place, `${where}: ${name} needs its argument "${arg}".`)
  for (const [arg, given] of Object.entries(args)) {
    // A path that a client function writes is a path, not a value to resolve.
    if (arg === 'path' && (name === 'set' || name === 'toggle' || name === 'clear')) {
      checkPath(place, given, `${where}: ${name}'s path`)
      continue
    }
    if (name === 'regex' && arg === 'pattern') {
      if (typeof given !== 'string') fail(place, `${where}: regex takes its pattern as text.`)
      if ([...given].length > MAX_PATTERN_LENGTH)
        fail(place, `${where}: regex takes a pattern of at most ${MAX_PATTERN_LENGTH} characters.`)
      try {
        new RegExp(given, 'u')
      } catch {
        fail(place, `${where}: regex's pattern ${JSON.stringify(given.slice(0, 64))} is not a regular expression.`)
      }
      continue
    }
    checkDynamic(place, given, `${where}: ${name}'s ${arg}`)
  }
}

function checkAction(place: Place, value: unknown, prop: string): SurfaceAction {
  if (isCall(value)) {
    checkCall(place, value, prop, true)
    return { functionCall: value }
  }
  if (isPlainObject(value) && isPlainObject(value.functionCall) && Object.keys(value).length === 1) {
    checkCall(place, value.functionCall as SurfaceFunctionCall, prop, true)
    return value as SurfaceAction
  }
  if (isPlainObject(value) && isPlainObject(value.event) && Object.keys(value).length === 1) {
    const event = value.event
    if (typeof event.name !== 'string' || !ACTION_NAME.test(event.name))
      fail(
        place,
        `${prop}'s action is named ${JSON.stringify(event.name)}; a name is a letter, then letters, digits, dots, colons, dashes and underscores, at most 128.`,
      )
    for (const key of Object.keys(event))
      if (!['name', 'context', 'userMessage'].includes(key)) fail(place, `${prop}'s action takes no "${key}".`)
    if (event.context !== undefined) {
      if (!isPlainObject(event.context)) fail(place, `${prop}'s action takes its context as an object.`)
      for (const [key, each] of Object.entries(event.context)) checkDynamic(place, each, `${prop}'s context.${key}`)
    }
    if (event.userMessage !== undefined) checkDynamic(place, event.userMessage, `${prop}'s userMessage`)
    return value as SurfaceAction
  }
  if (typeof value === 'function')
    fail(
      place,
      `${prop} is a function. A surface runs no code in the client: give it action('name') for the worker, or set, toggle or clear for the viewer's own data.`,
    )
  return fail(
    place,
    `${prop} takes an action: action('name'), set, toggle, clear, or a call of openUrl, openChat, openFile or quoteInChat.`,
  )
}

/**
 * An overlay whose open state is the viewer's own: `open` is bound under
 * `/view`; what hears it close is an event for the worker or nothing, since
 * the component writes the path itself; and one with a bound `open` is never
 * drawn for each item of a template, where every item would share the path.
 */
function checkOverlay(place: Place, name: keyof typeof SURFACE_VIEW_STATE, given: Record<string, unknown>): void {
  const change = SURFACE_VIEW_STATE[name].change
  const heard = given[change]
  if (heard !== undefined && !(isPlainObject(heard) && isPlainObject(heard.event)))
    fail(
      place,
      `its ${change} is an action('name') for the worker, or left out: the ${name} writes its open path itself as the person closes it.`,
    )
  if (given.open === undefined) return
  const open = given.open
  if (!isBinding(open) || !open['@path'].startsWith(`${SURFACE_VIEW_PATH}/`))
    fail(
      place,
      `its open is bound to a path under ${SURFACE_VIEW_PATH}, the viewer's own data, such as bind('${SURFACE_VIEW_PATH}/details').`,
    )
  if (place.inTemplate)
    fail(
      place,
      `a ${name} whose open is bound is not drawn for each item of a template. Put one ${name} outside the list, and keep the chosen item under ${SURFACE_VIEW_PATH}, such as ${SURFACE_VIEW_PATH}/selected.`,
    )
}

function checkLiteral(place: Place, prop: string, spec: PropSpec | undefined, value: unknown): void {
  if (!spec) return
  if (!spec.parse(value).ok)
    fail(
      place,
      `${prop} refuses ${JSON.stringify(value)?.slice(0, 120) ?? String(value)}; it takes ${describeSchema(spec.parse.schema)}.`,
    )
}

/** A schema in a few words, for an error. */
function describeSchema(schema: JsonSchema): string {
  if (Array.isArray(schema.enum)) return `one of ${schema.enum.map((each) => JSON.stringify(each)).join(', ')}`
  const parts: string[] = []
  if (typeof schema.type === 'string') parts.push(schema.type === 'integer' ? 'a whole number' : `a ${schema.type}`)
  if (typeof schema.minLength === 'number' && schema.minLength > 0)
    parts.push(`of at least ${schema.minLength} characters`)
  if (typeof schema.maxLength === 'number') parts.push(`of at most ${schema.maxLength} characters`)
  if (typeof schema.minimum === 'number') parts.push(`from ${schema.minimum}`)
  if (typeof schema.maximum === 'number') parts.push(`up to ${schema.maximum}`)
  if (typeof schema.pattern === 'string') parts.push(`matching /${schema.pattern}/`)
  if (typeof schema.description === 'string') parts.push(`(${schema.description})`)
  return parts.length > 0 ? parts.join(' ') : 'what the catalogue describes for it'
}

type Flat = { text: unknown[]; children: Array<SurfaceNode | SurfaceEach> }

/** A component's `text` and `children` props as given, sorted into its text and the components it holds. */
function flatten(place: Place, given: unknown, out: Flat): void {
  if (given === null || given === undefined || typeof given === 'boolean') return
  if (Array.isArray(given)) {
    for (const each of given) flatten(place, each, out)
    return
  }
  if (isSurfaceNode(given) || isEach(given)) {
    out.children.push(given)
    return
  }
  if (isFragment(given)) {
    flatten(place, given.children, out)
    return
  }
  if (typeof given === 'string' || typeof given === 'number' || isBinding(given) || isCall(given)) {
    if (out.children.length > 0)
      fail(place, 'its text comes before the components it holds; move the text to the start.')
    out.text.push(given)
    return
  }
  fail(place, `it holds ${JSON.stringify(given)?.slice(0, 80) ?? typeof given}, which is neither text nor a component.`)
}

/** Text given in pieces: literal pieces join into one; a binding or a call stands alone. */
function joinText(place: Place, pieces: unknown[]): unknown {
  if (pieces.length === 0) return undefined
  if (pieces.every((piece) => typeof piece === 'string' || typeof piece === 'number')) return pieces.join('')
  if (pieces.length === 1) return pieces[0]
  return fail(
    place,
    'its text mixes literal text with a binding or a call; write it as one value, such as call("formatString", { value: "${/count} open" }).',
  )
}

/** A fragment from the JSX runtime: its children, flattened in place. */
export type SurfaceFragment = { readonly kind: 'fragment'; readonly children: unknown }
const fragments = new WeakSet<object>()

export function fragment(children: unknown): SurfaceFragment {
  const made: SurfaceFragment = Object.freeze({ kind: 'fragment', children })
  fragments.add(made)
  return made
}

function isFragment(value: unknown): value is SurfaceFragment {
  return typeof value === 'object' && value !== null && fragments.has(value)
}

/**
 * The layout as the flat list of components that a surface sends, checked
 * against the catalogue and the limits. Throws a `SurfaceLayoutError` that
 * names the first component that is wrong.
 */
export function compileLayout(root: SurfaceNode): SurfaceLayout {
  if (!isSurfaceNode(root))
    throw new SurfaceLayoutError('A layout is one component made by a builder, such as Stack({ children: [...] }).')
  const components: SurfaceComponent[] = []
  const ids = new Map<string, string>()
  const events = new Map<string, string>()

  const visit = (
    node: SurfaceNode,
    id: string,
    parent: { component: ComponentName; id: string } | null,
    inTemplate: boolean,
    depth: number,
  ): void => {
    const made = nodes.get(node)!
    const name = made.component
    const place: Place = { id, what: `${name} "${id}"`, inTemplate }
    if (!isComponentName(name)) fail(place, 'the catalogue has no such component.')
    if (ids.has(id)) fail(place, `its id is also the id of the ${ids.get(id)}; give each component its own id.`)
    ids.set(id, `${name} "${id}"`)
    if (components.length >= COMPONENT_LIMITS.maxNodes)
      fail(place, `a layout holds at most ${COMPONENT_LIMITS.maxNodes} components.`)
    if (depth > COMPONENT_LIMITS.maxDepth) fail(place, `a layout nests at most ${COMPONENT_LIMITS.maxDepth} deep.`)

    const form = formOf(name)
    if (form.allowedParents && (!parent || !form.allowedParents.includes(parent.component)))
      fail(place, `a ${name} lives only in a ${form.allowedParents.join(' or ')}.`)

    const out: SurfaceComponent = { id, component: name }
    const given = made.props
    for (const [prop, value] of Object.entries(given)) {
      if (value === undefined || prop === 'id' || prop === 'text' || prop === 'children') continue
      if (prop === 'key') fail(place, 'a layout names a component with id, not key.')
      if (prop === 'checks') {
        if (!form.checks) fail(place, `a ${name} takes no checks.`)
        if (!Array.isArray(value)) fail(place, 'checks is a list of { condition, message }.')
        out['@checks'] = value.map((check: unknown, index) => {
          if (!isPlainObject(check) || !(isBinding(check.condition) || isCall(check.condition)))
            fail(place, `checks[${index}] is { condition, message? }, its condition bound or a call.`)
          checkDynamic(place, check.condition, `checks[${index}].condition`)
          if (check.message !== undefined && typeof check.message !== 'string')
            fail(place, `checks[${index}].message is text.`)
          return check as SurfaceCheck
        })
        continue
      }
      const propForm = form.props.get(prop)
      if (!propForm) {
        const known = [...form.props.keys()]
        fail(place, `a ${name} takes no prop "${prop}"; it takes ${known.join(', ') || 'nothing but visible'}.`)
      }
      if (propForm.action) {
        const checked = checkAction(place, value, prop)
        if ('event' in checked && !events.has(checked.event.name)) events.set(checked.event.name, place.what)
        out[prop] = checked
        continue
      }
      if (typeof value === 'function') fail(place, `${prop} is a function, and a surface runs no code in the client.`)
      if (isPlainObject(value) && (Object.hasOwn(value, 'event') || Object.hasOwn(value, 'functionCall')))
        fail(place, `${prop} is a value, not an action.`)
      checkDynamic(place, value, prop)
      if (!isBinding(value) && !isCall(value)) checkLiteral(place, prop, propForm.spec, value)
      out[prop] = value
    }
    for (const [prop, propForm] of form.props)
      if (propForm.required && given[prop] === undefined) fail(place, `a ${name} needs ${prop}.`)
    // What the props written as themselves say together; a bound prop is checked as each viewer draws it.
    const literal = Object.fromEntries(
      Object.entries(given).filter(
        ([prop, value]) => form.props.has(prop) && value !== undefined && !isBinding(value) && !isCall(value),
      ),
    )
    const problem = componentProblem(name, literal)
    if (problem) fail(place, `${problem}.`)
    if (Object.hasOwn(SURFACE_VIEW_STATE, name)) checkOverlay(place, name as keyof typeof SURFACE_VIEW_STATE, given)

    const flat: Flat = { text: [], children: [] }
    flatten(place, given.text, flat)
    flatten(place, given.children, flat)
    const text = joinText(place, flat.text)
    if (text !== undefined) {
      if (!form.text) fail(place, `a ${name} holds no text.`)
      checkDynamic(place, text, 'its text')
      if (typeof text === 'string' && text.length > COMPONENT_LIMITS.maxTextLength)
        fail(place, `its text is longer than ${COMPONENT_LIMITS.maxTextLength} characters.`)
      out.text = text
    }
    if (flat.children.length > 0 && !form.children)
      fail(place, `a ${name} holds ${form.text ? 'only text' : 'nothing'}.`)
    const allowed = (child: string) => !form.allowedChildren || form.allowedChildren.includes(child)
    const template = flat.children.filter(isEach)
    if (template.length > 0) {
      if (flat.children.length > 1)
        fail(place, 'a component holds either its components or one template from each(...), not both.')
      const list = template[0]!
      checkPath(place, list.path, 'its template')
      if (typeof list.key !== 'string' || list.key.length === 0 || list.key.startsWith('/'))
        fail(place, 'its template\'s key is a path relative to each item, such as "id".')
      if (list.key === '@index')
        fail(
          place,
          'its template is keyed by position, so an item would lose its state when the list is reordered; key it by a value of the item.',
        )
      if (!isSurfaceNode(list.item)) fail(place, "its template's item is a component made by a builder.")
      const item = nodes.get(list.item)!
      if (!allowed(item.component))
        fail(place, `a ${name} holds ${form.allowedChildren!.join(', ')}, not ${item.component}.`)
      const itemId = explicitId(list.item, `${id}_item`)
      out.children = { componentId: itemId, path: list.path, key: list.key } satisfies SurfaceTemplate
      components.push(out)
      visit(list.item, itemId, { component: name, id }, true, depth + 1)
      return
    }
    if (flat.children.length > 0) {
      const childIds: string[] = []
      flat.children.forEach((child, index) => {
        const childName = nodes.get(child as SurfaceNode)!.component
        if (!allowed(childName)) fail(place, `a ${name} holds ${form.allowedChildren!.join(', ')}, not ${childName}.`)
        childIds.push(explicitId(child as SurfaceNode, `${id}_${index}`))
      })
      out.children = childIds
      components.push(out)
      flat.children.forEach((child, index) =>
        visit(child as SurfaceNode, childIds[index]!, { component: name, id }, inTemplate, depth + 1),
      )
      return
    }
    components.push(out)
  }

  const explicitId = (node: SurfaceNode, derived: string): string => {
    const given = nodes.get(node)!.props.id
    if (given === undefined) return derived
    if (typeof given !== 'string' || !COMPONENT_ID.test(given) || given === 'root')
      throw new SurfaceLayoutError(
        `${node.component} "${derived}": its id ${JSON.stringify(given)} is not one a component may have: a letter or an underscore, then letters, digits and underscores, at most 128 in all, and not "root".`,
        derived,
      )
    return given
  }

  const rootId = nodes.get(root)!.props.id
  if (rootId !== undefined && rootId !== 'root')
    throw new SurfaceLayoutError(
      `${root.component} "root": the outermost component of a layout is always "root"; give the id ${JSON.stringify(rootId)} to a component inside it.`,
      'root',
    )
  visit(root, 'root', null, false, 1)
  const measured = measureSurfaceValue({ version: '1.0', updateComponents: { surfaceId: '', components } })
  if (!fitsSurfaceLimits(measured, SURFACE_MESSAGE_SIZE_LIMITS))
    throw new SurfaceLayoutError(
      `The layout measures more than a surface message may (${kib(SURFACE_MESSAGE_SIZE_LIMITS.maxSize)} and ${SURFACE_MESSAGE_SIZE_LIMITS.maxObjects} objects): draw lists with each(...) from the data instead of writing them out.`,
    )
  return Object.freeze({ components: Object.freeze(components), events })
}

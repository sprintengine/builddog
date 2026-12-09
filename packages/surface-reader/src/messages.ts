// The messages a surface is made of, as they arrive: A2UI 1.0 envelopes from
// the extension's worker, and the one envelope a client sends back. What is
// checked here comes before any of it reaches the A2UI reader: the protocol
// version, the catalogue, which surface a message is for, and its size.

import type { SurfaceComponent } from '../../extension-sdk/src/components/types.js'
import {
  COMPONENT_CATALOG,
  COMPONENT_CATALOG_VERSION,
  COMPONENT_LIMITS,
  isComponentName,
} from '../../extension-sdk/src/components/catalog.js'
import {
  COMPONENT_CATALOG_ID,
  SURFACE_FUNCTIONS,
  SURFACE_PROTOCOL_VERSION,
  SURFACE_VIEW_PATH,
  SURFACE_VIEW_STATE,
  treePropName,
} from '../../extension-sdk/src/components/surface-catalog.js'
import { readPattern } from './patterns.js'

/** A message from the worker to every viewer of a surface. */
export type SurfaceServerMessage =
  | {
      version: '1.0'
      createSurface: {
        surfaceId: string
        catalogId: string
        components?: SurfaceComponent[]
        dataModel?: Record<string, unknown>
      }
    }
  | { version: '1.0'; updateComponents: { surfaceId: string; components: SurfaceComponent[] } }
  | { version: '1.0'; updateDataModel: { surfaceId: string; path?: string; value?: unknown } }
  | { version: '1.0'; deleteSurface: { surfaceId: string } }

/** What a press sends to the worker: the action's name and its context, resolved against the viewer's data. */
export type SurfaceActionMessage = {
  version: '1.0'
  action: {
    name: string
    surfaceId: string
    sourceComponentId: string
    /** ISO 8601. */
    timestamp: string
    context: Record<string, unknown>
    userMessage?: string
  }
}

/**
 * The one template key that is not a path: it keys the items by their
 * position. Only A2UI translated from the basic catalogue, which names no key,
 * uses it; an item keyed so does not keep its state when the list is reordered.
 */
export const POSITION_KEY = '@index'

/**
 * The mark that the basic catalogue's translator puts on a template that it
 * keys by position. A symbol cannot come from JSON, so a worker cannot write
 * it: a template keyed by position that does not carry it is refused.
 */
export const POSITIONAL = Symbol('a template keyed by position')

/** Whether a message was applied, or the sentence that says why it was refused. The surface is unchanged by a refusal. */
export type SurfaceApplied = { ok: true } | { ok: false; error: string }

const KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'] as const
/** The kind of a message from the worker. */
export type SurfaceMessageKind = (typeof KINDS)[number]
type Kind = SurfaceMessageKind

/**
 * The most that one message may measure: its strings' lengths plus a fixed
 * cost for each value, and how many objects and arrays it holds. A message is
 * measured before the A2UI reader validates it, because that validation is
 * not bounded by size of its own.
 */
export const SURFACE_MESSAGE_LIMITS = {
  maxSize: COMPONENT_LIMITS.maxTreeBytes,
  maxObjects: 50_000,
  maxDepth: 128,
} as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Whether a value fits the limits. Each value is charged when it is reached,
 * before it is queued, and the walk stops at the first excess, so a long list
 * costs no more than the limit to refuse: the queue holds only objects and
 * lists, and never more of them than the limit allows.
 */
export function fitsSurfaceLimits(value: unknown): boolean {
  let size = 0
  let objects = 0
  const pending: { item: object; depth: number }[] = []
  /** Charges one value; false once a limit is passed. */
  const charge = (item: unknown, depth: number): boolean => {
    size += typeof item === 'string' ? 8 + item.length : 8
    if (size > SURFACE_MESSAGE_LIMITS.maxSize) return false
    if (item === null || typeof item !== 'object') return true
    if (++objects > SURFACE_MESSAGE_LIMITS.maxObjects || depth >= SURFACE_MESSAGE_LIMITS.maxDepth) return false
    if (!Array.isArray(item) && !isPlainObject(item)) return false
    pending.push({ item, depth })
    return true
  }
  if (!charge(value, 0)) return false
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { item, depth } = next
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index += 1) if (!charge(item[index], depth + 1)) return false
      continue
    }
    for (const key in item) {
      if (!Object.hasOwn(item, key)) continue
      size += key.length
      if (!charge((item as Record<string, unknown>)[key], depth + 1)) return false
    }
  }
  return true
}

/** What is wrong with the shape of a message's components, or null: each is an object with a text id and type. */
function componentShapeProblem(components: unknown): string | null {
  if (components === undefined) return null
  const sentence =
    'A component is an object with a text id and a text component, and a message holds its components in a list.'
  if (!Array.isArray(components)) return sentence
  for (const component of components)
    if (
      !isPlainObject(component) ||
      typeof component.id !== 'string' ||
      component.id.length === 0 ||
      typeof component.component !== 'string'
    )
      return sentence
  return null
}

/**
 * What is wrong with the templates among a message's components, or null.
 * The A2UI reader checks a child list by its own rules, which know no key, so
 * the catalogue's template is checked here: its component, its path and its
 * key, and nothing else.
 */
function templateProblem(components: unknown): string | null {
  if (!Array.isArray(components)) return null
  for (const component of components) {
    if (!isPlainObject(component) || !isPlainObject(component.children)) continue
    const template = component.children
    const name = JSON.stringify(typeof component.id === 'string' ? component.id.slice(0, 64) : '')
    if (typeof template.key !== 'string' || template.key.length === 0)
      return `The template of component ${name} names no key: a template names the path, relative to each item, whose value identifies the item.`
    if (template.key === POSITION_KEY && (template as { [POSITIONAL]?: true })[POSITIONAL] !== true)
      return `The template of component ${name} keys its items by position, which only A2UI written for the basic catalogue may do; a template names the path, relative to each item, whose value identifies the item.`
    const extra = Object.keys(template).find((field) => !['componentId', 'path', 'key'].includes(field))
    if (extra !== undefined)
      return `The template of component ${name} has a field ${JSON.stringify(extra.slice(0, 64))}; a template has only componentId, path and key.`
  }
  return null
}

/** Whether a function changes something (the data model, or the world) and returns nothing. */
export function isActingFunction(name: string): boolean {
  return Object.hasOwn(SURFACE_FUNCTIONS, name) && SURFACE_FUNCTIONS[name]!.returnType === 'void'
}

/** Whether a prop of a component is an action, given its name in the data form. */
function isActionProp(type: string, prop: string): boolean {
  if (!isComponentName(type)) return false
  const name = treePropName(type, prop)
  const props = COMPONENT_CATALOG[type].props as Record<string, { action?: true }>
  return name !== null && Object.hasOwn(props, name) && props[name]!.action === true
}

/** Every function call in a value, walked iteratively: the message has passed the size gate. */
function* callsIn(value: unknown): Generator<Record<string, unknown>> {
  const pending: unknown[] = [value]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (Array.isArray(next)) for (const each of next) pending.push(each)
    else if (isPlainObject(next)) {
      if (typeof next['@call'] === 'string') yield next
      for (const each of Object.values(next)) pending.push(each)
    }
  }
}

/** The segments that a path may not pass through, as the A2UI reader's data model refuses them. */
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

function isForbiddenPath(path: unknown): boolean {
  return (
    typeof path === 'string' &&
    path.split('/').some((segment) => FORBIDDEN_SEGMENTS.has(segment.replace(/~1/gu, '/').replace(/~0/gu, '~')))
  )
}

/** The functions whose `path` argument is a path in the surface's data. */
const DATA_PATH_CALLS: ReadonlySet<string> = new Set(['set', 'toggle', 'clear'])

/**
 * Every path that a component names: its template's path and key, its
 * bindings, and the data paths of its calls.
 */
function* pathsIn(component: Record<string, unknown>): Generator<unknown> {
  if (isPlainObject(component.children)) {
    yield component.children.path
    yield component.children.key
  }
  for (const [prop, value] of Object.entries(component)) {
    if (prop === 'children') continue
    const pending: unknown[] = [value]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (Array.isArray(next)) for (const each of next) pending.push(each)
      else if (isPlainObject(next)) {
        if (Object.hasOwn(next, '@path')) yield next['@path']
        // Only the functions that write the data name a data path in `path`; `openFile`'s is a file's path.
        if (typeof next['@call'] === 'string' && DATA_PATH_CALLS.has(next['@call']) && isPlainObject(next.args))
          yield next.args.path
        for (const each of Object.values(next)) pending.push(each)
      }
    }
  }
}

/** A component that names a path through a forbidden segment, refused before the path is ever read. */
/**
 * The longest path that a message may name, and the most segments in one:
 * far past what a panel's data needs, and short enough that resolving a path
 * is cheap and its cost is known.
 */
export const PATH_LIMITS = { maxLength: 1024, maxSegments: 32 } as const

function isOverlongPath(path: unknown): boolean {
  if (typeof path !== 'string') return false
  if (path.length > PATH_LIMITS.maxLength) return true
  let segments = 1
  for (let index = path.indexOf('/', 1); index !== -1; index = path.indexOf('/', index + 1)) segments += 1
  return segments > PATH_LIMITS.maxSegments
}

function pathProblem(components: unknown, path: unknown): string | null {
  const check = (where: string, each: unknown): string | null => {
    if (isOverlongPath(each))
      return `${where} names a path longer than BuildDog reads: a path is at most ${PATH_LIMITS.maxLength} characters and ${PATH_LIMITS.maxSegments} segments.`
    if (isForbiddenPath(each))
      return `${where} names a path through __proto__, constructor or prototype, which a surface's data cannot hold.`
    return null
  }
  const own = check('This message', path)
  if (own) return own
  if (!Array.isArray(components)) return null
  for (const component of components as Record<string, unknown>[])
    for (const each of pathsIn(component)) {
      const problem = check(`Component ${JSON.stringify((component.id as string).slice(0, 64))}`, each)
      if (problem) return problem
    }
  return null
}

/** A path as its decoded segments, for a path relative to an item or absolute; an empty path has none. */
export function pathSegments(path: string): string[] {
  const relative = path.startsWith('/') ? path.slice(1) : path
  if (relative === '') return []
  return relative.split('/').map((segment) => segment.replace(/~1/gu, '/').replace(/~0/gu, '~'))
}

/**
 * What is wrong with the expressions of a message's components, or null. A
 * function that changes something (`set`, `toggle`, `clear`, `openUrl`) runs
 * only from an action: drawing a surface reads it and never changes it, so a
 * call of one anywhere else is refused here, before anything is drawn.
 */
function expressionProblem(components: unknown): string | null {
  if (!Array.isArray(components)) return null
  for (const component of components as Record<string, unknown>[]) {
    const type = component.component as string
    const named = JSON.stringify((component.id as string).slice(0, 64))
    for (const [prop, value] of Object.entries(component)) {
      if (prop === 'children') continue
      const action = isActionProp(type, prop)
      for (const call of callsIn(value)) {
        const name = call['@call'] as string
        if (!action && isActingFunction(name))
          return `The ${prop.slice(0, 64)} of component ${named} calls ${name}, which changes something, so it may run only from an action such as a press.`
        if (name === 'regex') {
          const pattern = isPlainObject(call.args) ? call.args.pattern : undefined
          if (typeof pattern !== 'string')
            return `A regex check of component ${named} has a pattern that is not written out; it cannot be bound or computed.`
          const reading = readPattern(pattern)
          if (!reading.ok) return `A regex check of component ${named} is refused, because ${reading.why}.`
        }
      }
    }
  }
  return null
}

/**
 * What is wrong with an overlay's `open` among a message's components, or
 * null. It is the viewer's own data, so it is bound to an absolute path under
 * `/view`, where the worker does not write: a relative path would land in an
 * item of the shared model.
 */
function viewStateProblem(components: unknown): string | null {
  if (!Array.isArray(components)) return null
  for (const component of components) {
    if (!isPlainObject(component) || typeof component.component !== 'string') continue
    if (!Object.hasOwn(SURFACE_VIEW_STATE, component.component) || component.open === undefined) continue
    const open = component.open
    const path = isPlainObject(open) ? open['@path'] : undefined
    if (typeof path !== 'string' || !path.startsWith(`${SURFACE_VIEW_PATH}/`))
      return `The ${component.component} ${JSON.stringify(String(component.id).slice(0, 64))} binds its open to a path under ${SURFACE_VIEW_PATH}, the viewer's own data, such as {"@path": "${SURFACE_VIEW_PATH}/details"}.`
  }
  return null
}

/**
 * What is wrong with an overlay's close among a message's components, or
 * null. Closing is the viewer's own act, which the component writes to its
 * `open`, so the layout cannot undo it: the close (`onClose`, or a Menu's
 * `onOpenChange`) is an event for the worker, or absent, and never a call of
 * a function that runs here, which could open it again at once.
 */
function closeProblem(components: unknown): string | null {
  if (!Array.isArray(components)) return null
  for (const component of components) {
    if (!isPlainObject(component) || typeof component.component !== 'string') continue
    const type = component.component
    if (!Object.hasOwn(SURFACE_VIEW_STATE, type)) continue
    const prop = SURFACE_VIEW_STATE[type as keyof typeof SURFACE_VIEW_STATE].change
    const close = component[prop]
    if (close === undefined) continue
    if (!isPlainObject(close) || !isPlainObject(close.event) || Object.keys(close).length !== 1)
      return `The ${type} ${JSON.stringify(String(component.id).slice(0, 64))} is closed by the person, so its ${prop} is an event for the worker, or absent, and never a function call.`
  }
  return null
}

/** The version of BuildDog's catalogue that an id names, or null for an id that is not one of BuildDog's. */
function catalogVersionOf(id: unknown): number | null {
  if (typeof id !== 'string') return null
  const match = /^builddog\/catalog\/([1-9]\d{0,5})$/u.exec(id)
  return match ? Number(match[1]) : null
}

/**
 * A message's kind, its body, and the message to hand to the A2UI reader; or
 * why it cannot be read at all.
 */
export function readSurfaceMessage(
  raw: unknown,
):
  | { ok: true; kind: Kind; body: Record<string, unknown>; message: Record<string, unknown> }
  | { ok: false; error: string } {
  if (!isPlainObject(raw)) return { ok: false, error: 'A surface message is a JSON object.' }
  if (raw.version !== SURFACE_PROTOCOL_VERSION) {
    const named = typeof raw.version === 'string' ? `version ${JSON.stringify(raw.version.slice(0, 32))}` : 'no version'
    return {
      ok: false,
      error: `This surface message has ${named}, and BuildDog reads A2UI version ${SURFACE_PROTOCOL_VERSION} only.`,
    }
  }
  const kinds = KINDS.filter((kind) => Object.hasOwn(raw, kind))
  if (kinds.length !== 1 || Object.keys(raw).length !== 2)
    return {
      ok: false,
      error:
        'A surface message holds its version and exactly one of createSurface, updateComponents, updateDataModel and deleteSurface.',
    }
  const kind = kinds[0]!
  const given = raw[kind]
  if (!isPlainObject(given) || typeof given.surfaceId !== 'string' || given.surfaceId.length === 0)
    return { ok: false, error: `A ${kind} message names its surface.` }
  let body: Record<string, unknown> = given
  let message: Record<string, unknown> = raw
  if (kind === 'createSurface' && body.catalogId !== COMPONENT_CATALOG_ID) {
    // Each catalogue only adds to the one before it, so a surface written for an older one is drawn as
    // this one. Only a newer catalogue, which this client does not know, or one that is not BuildDog's, is refused.
    const written = catalogVersionOf(body.catalogId)
    if (written === null || written > COMPONENT_CATALOG_VERSION) {
      const named = typeof body.catalogId === 'string' ? JSON.stringify(body.catalogId.slice(0, 200)) : 'no catalogue'
      return {
        ok: false,
        error: `This surface is written for ${named}, and BuildDog draws the catalogue ${COMPONENT_CATALOG_ID} only.`,
      }
    }
    // The A2UI reader finds a catalogue by its id alone, so it is given this one's.
    body = { ...body, catalogId: COMPONENT_CATALOG_ID }
    message = { ...raw, [kind]: body }
  }
  // The size comes first, so that nothing after it walks more than the limit allows.
  if (!fitsSurfaceLimits(raw))
    return {
      ok: false,
      error: `This ${kind} message is larger than BuildDog reads: at most ${SURFACE_MESSAGE_LIMITS.maxSize / 1024} KiB and ${SURFACE_MESSAGE_LIMITS.maxObjects} objects and lists.`,
    }
  const shape = componentShapeProblem(body.components)
  if (shape) return { ok: false, error: shape }
  const template =
    templateProblem(body.components) ?? viewStateProblem(body.components) ?? closeProblem(body.components)
  if (template) return { ok: false, error: template }
  const path = pathProblem(body.components, body.path)
  if (path) return { ok: false, error: path }
  const expression = expressionProblem(body.components)
  if (expression) return { ok: false, error: expression }
  return { ok: true, kind, body, message }
}

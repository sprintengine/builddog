// Checking a tree that the surface reader built from a worker's surface,
// before Studio draws it. The surface comes from the extension's own code, so
// it is untrusted: this returns a fresh copy holding only known fields.
// Structure and the limits refuse a render; an unknown prop or value is
// dropped with a warning; an unknown component, one missing a required prop,
// or one whose data is over its own cap is drawn as a placeholder.
//
// Iterative, so a hostile depth cannot overflow the window's stack.

import {
  COMPONENT_CATALOG,
  COMPONENT_COMMON_PROPS,
  COMPONENT_EDIT_PROP,
  COMPONENT_INLINE,
  COMPONENT_INTERACTIVE,
  COMPONENT_LIMITS as LIMITS,
  COMPONENT_CONTEXT_MENU_HOSTS,
  COMPONENT_MENU_TRIGGERS,
  COMPONENT_SLOT_CHILDREN,
  COMPONENT_SLOT_PARENT,
  componentProblem,
  isComponentIcon,
  isComponentName,
  type ComponentChildPolicy,
  type ComponentName,
  type PropSpec,
} from './catalog.js'

/** A component Studio does not draw (a newer catalogue, a typo, a missing required prop, data over its cap). */
export type UnsupportedNode = { type: 'Unsupported'; key?: string; props: { name: string }; children: [] }

export type ComponentNode = {
  type: ComponentName
  key?: string
  props: Record<string, unknown>
  children: ComponentChild[]
}

/** Numbers are turned into text as the tree is checked. */
export type ComponentChild = ComponentNode | UnsupportedNode | string

export type ComponentTreeResult =
  | { ok: true; tree: ComponentNode | UnsupportedNode | null; nodes: number; warnings: string[] }
  | { ok: false; error: string }

const NODE_FIELDS: ReadonlySet<string> = new Set(['type', 'key', 'props', 'children'])
// A flat cost per node keeps the byte budget meaningful for trees of empty nodes.
const NODE_OVERHEAD_BYTES = 32
// A floor per string: thousands of empty texts are not free to check.
const TEXT_OVERHEAD_BYTES = 8
const UNKNOWN_COMPONENT_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/u
const MAX_WARNINGS = 20
// Each slot child's own slot: a ListItem lives only where `items` is the
// policy, a BoardCard only where `lane` is.
const SLOT_POLICY: ReadonlyMap<string, ComponentChildPolicy> = new Map(
  (Object.entries(COMPONENT_SLOT_CHILDREN) as [ComponentChildPolicy, readonly string[]][]).flatMap(([policy, types]) =>
    types.map((type) => [type, policy] as const),
  ),
)
const SLOT_PARENT: Record<string, string> = COMPONENT_SLOT_PARENT

function slotChildren(policy: ComponentChildPolicy): readonly string[] | undefined {
  return Object.hasOwn(COMPONENT_SLOT_CHILDREN, policy)
    ? COMPONENT_SLOT_CHILDREN[policy as keyof typeof COMPONENT_SLOT_CHILDREN]
    : undefined
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Whether a raw node says `visible: false`. */
function isHidden(node: unknown): boolean {
  return isPlainObject(node) && isPlainObject(node.props) && node.props.visible === false
}

class TreeRefusal extends Error {}

function refuse(path: string, message: string): never {
  throw new TreeRefusal(`${path}: ${message}`)
}

/** Props as the catalogue reads them; null when the component is drawn as a placeholder. */
function readProps(
  type: ComponentName,
  raw: Record<string, unknown>,
  warn: (message: string) => void,
): Record<string, unknown> | null {
  const specs: Record<string, PropSpec> = COMPONENT_CATALOG[type].props
  const props: Record<string, unknown> = {}
  let placeholder = false
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue
    const spec = Object.hasOwn(specs, name)
      ? specs[name]
      : Object.hasOwn(COMPONENT_COMMON_PROPS, name)
        ? COMPONENT_COMMON_PROPS[name]
        : undefined
    if (!spec) {
      warn(`${type}: ignored unknown prop "${name.slice(0, 64)}"`)
      continue
    }
    const parsed = spec.parse(value)
    if (!parsed.ok) {
      // A required prop over its own cap (a Table's 5001st row) draws a placeholder, said as such.
      if (spec.required) {
        warn(`${type}: ${name} is invalid or over its limit; showing a placeholder`)
        placeholder = true
      } else if (name !== COMPONENT_EDIT_PROP) warn(`${type}: ignored invalid ${name}`)
      continue
    }
    props[name] = parsed.value
  }
  if (placeholder) return null
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.required && !Object.hasOwn(props, name)) {
      warn(`${type}: missing required ${name}; showing a placeholder`)
      return null
    }
  }
  // What the props say together: a chart's records against its series, in words the author can act on.
  const problem = componentProblem(type, props)
  if (problem) {
    warn(`${type}: ${problem}; showing a placeholder`)
    return null
  }
  if (typeof props.icon === 'string' && !isComponentIcon(props.icon))
    warn(`${type}: unknown icon "${props.icon}"; showing a fallback glyph`)
  if (type === 'Icon' && typeof props.name === 'string' && !isComponentIcon(props.name))
    warn(`Icon: unknown icon "${props.name}"; showing a fallback glyph`)
  return props
}

type Pending = {
  raw: unknown
  depth: number
  parentType: string | null
  policy: ComponentChildPolicy
  /** Inside a ListItem with onPress, or a BoardCard, which stays the only press target: its type. */
  inPressable: string | null
  siblingKeys: Set<string>
  out: ComponentChild[]
  path: string
}

/**
 * A board's lane ids, and its card ids across all its lanes, must be unique:
 * a move names a card and two lanes by id. What repeats, read from the raw
 * children before they are checked, or null.
 */
/** A raw child's type, before it is checked. */
function rawType(node: unknown): unknown {
  return isPlainObject(node) ? node.type : undefined
}

/**
 * What is wrong with a Menu's or a card's raw children, or null. A Menu has at
 * most one trigger, and one with none is the context menu of the BoardCard or
 * ListItem that holds it directly, of which there is one at most.
 */
function menuStructure(type: string, parentType: string | null, rawChildren: unknown[]): string | null {
  if (type === 'Menu') {
    const triggers = rawChildren.filter((child) => COMPONENT_MENU_TRIGGERS.has(rawType(child) as string)).length
    if (triggers > 1) return 'a Menu holds one Button or IconButton to open it, not more'
    if (triggers === 0 && !COMPONENT_CONTEXT_MENU_HOSTS.has(parentType ?? ''))
      return "a Menu needs a Button or IconButton to open it, unless it is a BoardCard's or a ListItem's context menu"
    return null
  }
  if (!COMPONENT_CONTEXT_MENU_HOSTS.has(type)) return null
  const menus = rawChildren.filter((child) => {
    if (rawType(child) !== 'Menu') return false
    const children = (child as { children?: unknown }).children
    return !Array.isArray(children) || !children.some((each) => COMPONENT_MENU_TRIGGERS.has(rawType(each) as string))
  }).length
  return menus > 1 ? `a ${type} has one context menu, not more` : null
}

function repeatedBoardId(rawChildren: unknown[]): string | null {
  const lanes = new Set<string>()
  const cards = new Set<string>()
  const idOf = (node: unknown, type: string): string | undefined => {
    if (!isPlainObject(node) || node.type !== type || !isPlainObject(node.props)) return undefined
    return typeof node.props.id === 'string' ? node.props.id : undefined
  }
  for (const lane of rawChildren) {
    const id = idOf(lane, 'Lane')
    if (id === undefined) continue
    if (lanes.has(id)) return `lane id ${JSON.stringify(id.slice(0, 64))} is used twice; lane ids must be unique`
    lanes.add(id)
    const children = (lane as { children?: unknown }).children
    if (!Array.isArray(children)) continue
    for (const card of children) {
      const cardId = idOf(card, 'BoardCard')
      if (cardId === undefined) continue
      if (cards.has(cardId))
        return `card id ${JSON.stringify(cardId.slice(0, 64))} is used twice; card ids must be unique on the board`
      cards.add(cardId)
    }
  }
  return null
}

/** Check an untrusted tree: a fresh, known-only copy, or why it is refused. */
export function parseComponentTree(raw: unknown): ComponentTreeResult {
  if (raw === null) return { ok: true, tree: null, nodes: 0, warnings: [] }
  const warnings = new Set<string>()
  const warn = (message: string): void => {
    if (warnings.size < MAX_WARNINGS) warnings.add(message)
  }
  const root: ComponentChild[] = []
  const stack: Pending[] = [
    {
      raw,
      depth: 1,
      parentType: null,
      policy: 'any',
      inPressable: null,
      siblingKeys: new Set(),
      out: root,
      path: 'tree',
    },
  ]
  let nodes = 0
  let texts = 0
  let bytes = 0
  try {
    for (let next = stack.pop(); next; next = stack.pop()) {
      const { raw: item, depth, parentType, policy, inPressable, siblingKeys, out, path } = next
      if (typeof item === 'string' || typeof item === 'number') {
        if (policy === 'none' || slotChildren(policy) || parentType === null)
          refuse(path, `${parentType ?? 'the root'} does not take text`)
        if (typeof item === 'number' && !Number.isFinite(item)) refuse(path, 'numbers must be finite')
        const text = String(item)
        if (text.length > LIMITS.maxTextLength) refuse(path, `a text is longer than ${LIMITS.maxTextLength}`)
        if (nodes + ++texts > LIMITS.maxNodes) refuse(path, `more than ${LIMITS.maxNodes} nodes`)
        bytes += TEXT_OVERHEAD_BYTES + text.length
        if (bytes > LIMITS.maxTreeBytes) refuse(path, `the tree is larger than ${LIMITS.maxTreeBytes / 1024} KiB`)
        out.push(text)
        continue
      }
      if (!isPlainObject(item)) refuse(path, 'expected a component, a string or a number')
      const type = item.type
      const known = isComponentName(type)
      if (!known && (typeof type !== 'string' || !UNKNOWN_COMPONENT_NAME.test(type)))
        refuse(path, `invalid component name ${JSON.stringify(String(type)).slice(0, 80)}`)
      if (policy === 'none' || policy === 'text') refuse(path, `${parentType} takes only text`)
      // A BoardCard's footer is inline, and its context menu is the one other thing it holds.
      const cardMenu = type === 'Menu' && parentType === 'BoardCard'
      if (policy === 'inline' && known && !COMPONENT_INLINE.has(type) && !cardMenu)
        refuse(path, `${parentType} takes only text, Text, Link, Code, Badge, RelativeTime, Icon and AgentIcon`)
      const slot = slotChildren(policy)
      const ownSlot = SLOT_POLICY.get(type as string)
      const menuTrigger = policy === 'menu' && COMPONENT_MENU_TRIGGERS.has(type as string)
      if (slot !== undefined && !slot.includes(type as string) && !menuTrigger)
        refuse(
          path,
          policy === 'menu'
            ? `${parentType} holds only MenuItem and one Button or IconButton that opens it`
            : `${parentType} holds only ${slot.join(' and ')}`,
        )
      if (ownSlot !== undefined && ownSlot !== policy)
        refuse(path, `${type as string} must be a direct child of ${SLOT_PARENT[type as string] ?? 'its container'}`)
      if (inPressable && COMPONENT_INTERACTIVE.has(type as string))
        refuse(
          path,
          inPressable === 'BoardCard'
            ? `a BoardCard cannot hold a ${type as string}`
            : `a ListItem with onPress cannot hold a ${type as string}`,
        )
      if (++nodes + texts > LIMITS.maxNodes) refuse(path, `more than ${LIMITS.maxNodes} nodes`)
      if (depth > LIMITS.maxDepth) refuse(path, `deeper than ${LIMITS.maxDepth}`)
      for (const field of Object.keys(item))
        if (!NODE_FIELDS.has(field)) refuse(path, `unknown node field ${field.slice(0, 64)}`)
      const key = item.key
      if (key !== undefined) {
        if (typeof key !== 'string' || key.length > LIMITS.maxLabelLength) refuse(path, 'a key is a short string')
        if (siblingKeys.has(key)) refuse(path, `duplicate key ${JSON.stringify(key.slice(0, 64))} among siblings`)
        siblingKeys.add(key)
      }
      const keyField = key === undefined ? {} : { key: key as string }
      // A hidden component is checked whole, and then neither it nor what it holds is drawn.
      const into = isHidden(item) ? [] : out
      if (!known) {
        warn(`unknown component ${type as string}; showing a placeholder`)
        into.push({ type: 'Unsupported', ...keyField, props: { name: type as string }, children: [] })
        bytes += NODE_OVERHEAD_BYTES + (type as string).length
        continue
      }
      const rawProps = item.props ?? {}
      if (!isPlainObject(rawProps) || Object.keys(rawProps).length > LIMITS.maxPropsPerNode)
        refuse(path, `props are an object of at most ${LIMITS.maxPropsPerNode} fields`)
      for (const [name, value] of Object.entries(rawProps)) {
        // Labels are capped whole-render: a 1 KiB label is a structural limit, not a component's data.
        if (
          typeof value === 'string' &&
          (name === 'label' || name === 'title' || name === 'description' || name === 'placeholder') &&
          value.length > LIMITS.maxLabelLength
        )
          refuse(path, `${type}'s ${name} is longer than ${LIMITS.maxLabelLength}`)
      }
      if (type === 'Select' && Array.isArray(rawProps.options) && rawProps.options.length > LIMITS.maxSelectOptions)
        refuse(path, `a Select has more than ${LIMITS.maxSelectOptions} options`)
      const rawChildren = item.children === undefined ? [] : item.children
      if (!Array.isArray(rawChildren)) refuse(path, 'children must be an array')
      if (rawChildren.length > LIMITS.maxNodes) refuse(path, `more than ${LIMITS.maxNodes} children`)
      const menuProblem = menuStructure(type, parentType, rawChildren)
      if (menuProblem) refuse(path, menuProblem)
      const props = readProps(type, rawProps, warn)
      if (props) delete props.visible
      // A menu's button opens the menu, so a press handler on it would never run.
      if (menuTrigger && props && props.onPress !== undefined) {
        delete props.onPress
        warn(`Menu: its ${type}'s onPress is ignored; the ${type} opens the menu`)
      }
      const repeated = type === 'Board' && props ? repeatedBoardId(rawChildren) : null
      if (repeated) warn(`Board: ${repeated}; showing a placeholder`)
      if (!props || repeated) {
        into.push({ type: 'Unsupported', ...keyField, props: { name: type }, children: [] })
        bytes += NODE_OVERHEAD_BYTES + type.length
        continue
      }
      bytes += NODE_OVERHEAD_BYTES + JSON.stringify(props).length
      if (bytes > LIMITS.maxTreeBytes) refuse(path, `the tree is larger than ${LIMITS.maxTreeBytes / 1024} KiB`)
      const children: ComponentChild[] = []
      into.push({ type, ...keyField, props, children })
      const childKeys = new Set<string>()
      // A BoardCard is one target whether or not it is pressed: it moves, and it takes focus to be moved.
      const childInPressable =
        inPressable ??
        (type === 'BoardCard' ? 'BoardCard' : type === 'ListItem' && props.onPress !== undefined ? 'ListItem' : null)
      // Pushed in reverse, so they pop in document order.
      for (let index = rawChildren.length - 1; index >= 0; index--) {
        stack.push({
          raw: rawChildren[index],
          depth: depth + 1,
          parentType: type,
          policy: COMPONENT_CATALOG[type].children,
          inPressable: childInPressable,
          siblingKeys: childKeys,
          out: children,
          path: `${path}.children.${index}`,
        })
      }
    }
  } catch (error) {
    if (error instanceof TreeRefusal) return { ok: false, error: error.message }
    throw error
  }
  const tree = root[0]
  if (typeof tree === 'object') return { ok: true, tree, nodes: nodes + texts, warnings: [...warnings] }
  // A hidden root draws nothing, as a null tree does.
  if (isHidden(raw)) return { ok: true, tree: null, nodes: nodes + texts, warnings: [...warnings] }
  return { ok: false, error: 'tree: expected a component' }
}

/** Every callback id a checked tree binds, for the window to know what a press may name. */
export function componentTreeCallbacks(tree: ComponentChild | null): Set<string> {
  const ids = new Set<string>()
  const pending: unknown[] = tree ? [tree] : []
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typeof next !== 'object' || next === null) continue
    const node = next as ComponentNode
    for (const value of Object.values(node.props ?? {})) {
      if (isPlainObject(value) && typeof value.$callback === 'string') ids.add(value.$callback)
    }
    if (Array.isArray(node.children)) pending.push(...node.children)
  }
  return ids
}

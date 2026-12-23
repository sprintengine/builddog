// The window's side of a panel under test: what BuildDog draws of a checked
// component tree, and the person's hands on it. It finds what is drawn, keeps
// each value control's state by the edit protocol (componentValue.ts in the
// app), shows only what BuildDog would show (the selected tab, an open
// Collapsible, an open overlay), and turns a press, a typed character, a
// chosen menu item or a moved card into the callback that the tree names.
// A surface panel under test (testing-surfaces.ts) draws here the tree that
// the surface reader builds from what the worker sends.

import { COMPONENT_EDIT_PROP, componentValueControl } from './components/catalog.js'
import type { ComponentChild, ComponentNode } from './components/tree.js'
import type { ModuleChatRuntimeOption } from './conversation.js'

// ── What a test reads ───────────────────────────────────────────────────────

// ── What a test reads ───────────────────────────────────────────────────────

/** Matches on any field given: `text` and `label` exactly, or by RegExp. */
export type PanelQuery = {
  type?: string
  role?: string
  text?: string | RegExp
  /** A control's `label`, a card's, list item's or collapsible's `title`. */
  label?: string | RegExp
  /** The element's `key`. */
  testId?: string
}

/** One drawn element: a snapshot of the tree as it was when found. */
export type PanelElement = {
  readonly type: string
  readonly key: string
  /** Its props as drawn; a handler shows as `'[handler]'`. */
  readonly props: Readonly<Record<string, unknown>>
  /** Its text, and its children's, as drawn. */
  readonly text: string
}

/** A plain tree for snapshots: what Studio draws, handlers as `'[handler]'`. */
export type PanelTreeNode = {
  type: string
  key?: string
  props: Record<string, unknown>
  children: Array<PanelTreeNode | string>
}

export type PanelTarget = PanelElement | PanelQuery

/** What the window hands back to the panel's side. */
export type PanelWindowHost = {
  /** A callback of the drawn tree, with its arguments and a value control's edit number. */
  dispatch(callback: string, args: unknown[], edit?: number): void
  /** Runs one of the person's acts, then waits until the panel has answered it. */
  act(run: () => void): Promise<void>
  /** A press on a still control grants one gesture, for what needs one (opening a URL). */
  grantGesture(): void
  /** A Link with an href and no onPress opens its address. */
  openUrl(href: string): void
  /** The chat runtimes that an AgentPicker lists. */
  chatRuntimes: readonly ModuleChatRuntimeOption[]
}

/** The person's hands on a drawn panel, and what they can read of it. */
export type PanelControls = {
  find(query: PanelQuery): PanelElement | null
  findAll(query: PanelQuery): PanelElement[]
  /**
   * Press a Button, IconButton, Link, ListItem or BoardCard. A press on any but
   * a BoardCard grants one gesture, as a press on a still control does; a card
   * moves, so a press on one grants none.
   */
  press(target: PanelTarget): Promise<void>
  /**
   * Move a draggable BoardCard as a drag or the keyboard does: into the lane
   * `toLaneId` (its own by default) at `index`, its place there once moved,
   * counting from 0 and leaving the card out. The Board's `onMove` hears it,
   * unless the card is already there: BuildDog sends nothing for that.
   */
  move(card: PanelTarget, to: { toLaneId?: string; index: number }): Promise<void>
  /**
   * Choose an item of a Menu, as the person does: open it from its button, or
   * from the BoardCard or ListItem whose context menu it is, and pick the item
   * by its label. The target is the Menu, its button, or the card.
   */
  choose(menu: PanelTarget, item: string | RegExp): Promise<void>
  /**
   * Close an open Dialog or Drawer as the person does: Escape, the close
   * button, the scrim and a Dialog's cancel button all call its `onClose`,
   * numbered by the edit protocol. It stays closed until the panel has handled it.
   */
  dismiss(overlay: PanelTarget): Promise<void>
  /** Press an open Dialog's confirm button: its `onConfirm`, drawn when it has a `confirmLabel`. */
  confirm(dialog: PanelTarget): Promise<void>
  /**
   * Set a DateTimeInput as the person does with its day and time fields: a
   * moment on a whole minute, or null to clear the day. One outside `min` and
   * `max` is brought to the nearer, as BuildDog does.
   */
  setDateTime(input: PanelTarget, at: number | null): Promise<void>
  /** Choose a runtime, a model and an effort in an AgentPicker, as the person does in BuildDog's picker. */
  pick(picker: PanelTarget, choice: { cli: string; model?: string; effort?: string }): Promise<void>
  /**
   * Save a value in a SecretField. The panel hears `onSaved`, as in BuildDog,
   * and the value goes nowhere: a test's own fake secrets service holds what
   * the handler then uses.
   */
  saveSecret(target: PanelTarget): Promise<void>
  /** Type into an Input or Textarea, one edit per character. */
  type(target: PanelTarget, text: string, options?: { replace?: boolean; submit?: boolean }): Promise<void>
  submit(target: PanelTarget): Promise<void>
  /** A Switch, Checkbox or Collapsible. */
  toggle(target: PanelTarget): Promise<void>
  /** A Select's, RadioGroup's or Tabs' value. */
  select(target: PanelTarget, value: string): Promise<void>
  slide(target: PanelTarget, value: number): Promise<void>
  sort(table: PanelTarget, column: string): Promise<void>
  selectRows(table: PanelTarget, keys: string[]): Promise<void>
  activateRow(table: PanelTarget, key: string): Promise<void>
  loadMore(table: PanelTarget): Promise<void>
  expand(tree: PanelTarget, key: string): Promise<void>
  collapse(tree: PanelTarget, key: string): Promise<void>
  /** An item of a Tree or a Timeline. */
  selectItem(target: PanelTarget, key: string): Promise<void>
  activateItem(tree: PanelTarget, key: string): Promise<void>
  /** What BuildDog shows in a value control now, by the edit protocol. */
  valueOf(target: PanelTarget): unknown
  /** A Table's row keys, in the order drawn. */
  rowsOf(table: PanelTarget): string[]
  /** A Tree's open items. */
  expandedOf(tree: PanelTarget): string[]
  /** The drawn tree, or null before the first draw. */
  tree(): PanelTreeNode | null
}

export type PanelWindow = {
  readonly controls: PanelControls
  /** Draws a checked tree, or nothing: what is typed in a control that is still drawn is kept. */
  draw(tree: ComponentNode | null): void
}

// ── The window's side ───────────────────────────────────────────────────────

/** The role BuildDog draws a node with: a BoardCard is a button only when it has an onPress. */
function roleOf(node: ComponentNode): string | undefined {
  if (node.type === 'BoardCard') return node.props.onPress === undefined ? undefined : 'button'
  return Object.hasOwn(ROLES, node.type) ? ROLES[node.type] : undefined
}

const ROLES: Record<string, string> = {
  Button: 'button',
  IconButton: 'button',
  Link: 'link',
  Input: 'textbox',
  Textarea: 'textbox',
  SecretField: 'textbox',
  Switch: 'switch',
  Checkbox: 'checkbox',
  Select: 'combobox',
  RadioGroup: 'radiogroup',
  Slider: 'slider',
  Tabs: 'tablist',
  Tab: 'tab',
  Table: 'table',
  Tree: 'tree',
  Heading: 'heading',
  List: 'list',
  ListItem: 'listitem',
  Progress: 'progressbar',
  Spinner: 'status',
  Image: 'img',
  Callout: 'note',
  Toolbar: 'toolbar',
  Collapsible: 'group',
  Board: 'group',
  Lane: 'region',
  StackedProgress: 'progressbar',
  Icon: 'img',
  AgentIcon: 'img',
  AgentPicker: 'button',
  Menu: 'menu',
  MenuItem: 'menuitem',
  Dialog: 'dialog',
  Drawer: 'dialog',
  DateTimeInput: 'group',
  Chart: 'figure',
  Stat: 'group',
  Sparkline: 'img',
  Steps: 'list',
  Timeline: 'tree',
}

const DEFAULT_PROP: Record<string, string> = {
  value: 'defaultValue',
  checked: 'defaultChecked',
  open: 'defaultOpen',
  selected: 'defaultSelected',
}

type ControlState = { local: unknown; remote: unknown; acked: number; sent: number }

type Located = { node: ComponentNode; path: string }

function isCallbackRef(value: unknown): value is { $callback: string } {
  return typeof value === 'object' && value !== null && typeof (value as { $callback?: unknown }).$callback === 'string'
}

function callbackOf(node: ComponentNode, prop: string): string | undefined {
  const value = node.props[prop]
  return isCallbackRef(value) ? value.$callback : undefined
}

function firstEnabledTab(node: ComponentNode): string {
  const tab = node.children.find(
    (child): child is ComponentNode =>
      typeof child === 'object' && child.type === 'Tab' && child.props.disabled !== true,
  )
  return tab ? String(tab.props.value ?? '') : ''
}

function fallbackValue(node: ComponentNode): unknown {
  switch (node.type) {
    case 'Switch':
    case 'Checkbox':
    case 'Collapsible':
      return false
    case 'Slider':
      return typeof node.props.min === 'number' ? node.props.min : 0
    case 'Table':
      return []
    case 'Tabs':
      return firstEnabledTab(node)
    case 'AgentPicker':
    case 'DateTimeInput':
      return null
    default:
      return ''
  }
}

/** An AgentPicker's choice as one comparable string, or undefined when the panel gave none. */
function agentChoiceOf(node: ComponentNode): string | undefined {
  const { cli, model, effort } = node.props
  if (typeof cli !== 'string') return undefined
  return JSON.stringify({
    cli,
    ...(typeof model === 'string' ? { model } : {}),
    ...(typeof effort === 'string' ? { effort } : {}),
  })
}

function describeQuery(query: PanelQuery): string {
  return JSON.stringify(query, (_key, value: unknown) => (value instanceof RegExp ? String(value) : value))
}

function matchesText(actual: string | undefined, wanted: string | RegExp): boolean {
  if (actual === undefined) return false
  return typeof wanted === 'string' ? actual === wanted : wanted.test(actual)
}

function plainProps(node: ComponentNode): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node.props)) {
    if (name === COMPONENT_EDIT_PROP) continue
    props[name] = isCallbackRef(value) ? '[handler]' : structuredClone(value)
  }
  return props
}

function keyMatches(key: string | undefined, testId: string): boolean {
  if (key === undefined) return false
  // An author's key is scoped by the components and arrays around it (`#0:row-1`).
  return key === testId || key.endsWith(`:${testId}`) || key.endsWith(`.${testId}`)
}

/** The window that draws a panel's checked tree, with the panel's side behind `host`. */
export function createPanelWindow(host: PanelWindowHost): PanelWindow {
  let tree: ComponentNode | null = null
  const controls = new Map<string, ControlState>()
  // A Tree's open items that the panel does not hold itself.
  const ownExpanded = new Map<string, Set<string>>()

  function dispatch(callback: string | undefined, args: unknown[], edit?: number): void {
    if (callback) host.dispatch(callback, args, edit)
  }

  // ── The edit protocol, as the window keeps it ──
  /**
   * What the window draws of a node's children: only the selected tab's content
   * (the tab with the Tabs' value, else the first enabled one), and a
   * Collapsible's only while open.
   */
  function shownChildren(node: ComponentNode, path: string): ComponentChild[] {
    // An overlay's body is drawn only while it is open.
    if (node.type === 'Dialog' || node.type === 'Drawer')
      return controlState(node, path)?.local === true ? node.children : []
    // A menu's items are drawn only while it is open: `choose` reaches them.
    if (node.type === 'Menu')
      return node.children.filter((child) => typeof child !== 'object' || child.type !== 'MenuItem')
    if (node.type === 'Collapsible') return controlState(node, path)?.local === true ? node.children : []
    if (node.type !== 'Tabs') return node.children
    const value = controlState(node, path)?.local
    const tabs = node.children.filter(
      (child): child is ComponentNode => typeof child === 'object' && child.type === 'Tab',
    )
    const selected = tabs.find((tab) => tab.props.value === value) ?? tabs.find((tab) => tab.props.disabled !== true)
    return node.children.map((child) =>
      typeof child === 'object' && child.type === 'Tab' && child !== selected
        ? { ...(child as ComponentNode), children: [] }
        : child,
    )
  }

  /** Every node the window draws, parents first; hidden content is not walked. */
  function walk(visit: (node: ComponentNode, path: string) => void): void {
    const visitAll = (children: ComponentChild[], parent: string) => {
      children.forEach((child, index) => {
        if (typeof child !== 'object' || child.type === 'Unsupported') return
        const node = child as ComponentNode
        const path = `${parent}/${node.key ?? `#${index}`}`
        visit(node, path)
        visitAll(shownChildren(node, path), path)
      })
    }
    if (tree) visitAll([tree], '')
  }

  function syncControls(): void {
    const seen = new Set<string>()
    walk((node, path) => {
      if (node.type === 'AgentPicker') return syncControl(seen, node, path, agentChoiceOf(node), undefined)
      if (node.type === 'Dialog' || node.type === 'Drawer')
        return syncControl(seen, node, path, node.props.open === true, undefined)
      const control = componentValueControl(node.type)
      if (!control) return
      syncControl(seen, node, path, node.props[control.value], node.props[DEFAULT_PROP[control.value]!])
    })
    // A control the window no longer draws (gone from the tree, or in a tab or
    // Collapsible now hidden) is unmounted there, and what was typed in it with it.
    for (const id of [...controls.keys()]) if (!seen.has(id)) controls.delete(id)
  }

  /** One control's state, by the edit protocol: a render that lags the person's edits leaves the value alone. */
  function syncControl(seen: Set<string>, node: ComponentNode, path: string, value: unknown, fallback: unknown): void {
    const id = `${node.type}${path}`
    seen.add(id)
    const acked = typeof node.props[COMPONENT_EDIT_PROP] === 'number' ? (node.props[COMPONENT_EDIT_PROP] as number) : 0
    const state = controls.get(id)
    if (!state) {
      controls.set(id, { local: value ?? fallback ?? fallbackValue(node), remote: value, acked, sent: 0 })
      return
    }
    if (!Object.is(state.remote, value) || state.acked !== acked) {
      const caughtUp = acked >= state.sent
      state.local = value !== undefined && caughtUp ? value : state.local
      state.remote = value
      state.acked = acked
    }
  }

  // ── Finding what is drawn ──
  type Drawn = { node: ComponentNode; path: string; text: string; children: Drawn[] }

  function drawn(): Drawn | null {
    const build = (node: ComponentNode, path: string): Drawn => {
      const parts: string[] = []
      const children: Drawn[] = []
      shownChildren(node, path).forEach((child, index) => {
        if (typeof child === 'string') {
          parts.push(child)
          return
        }
        if (child.type === 'Unsupported') return
        const built = build(child as ComponentNode, `${path}/${child.key ?? `#${index}`}`)
        children.push(built)
        if (built.text) parts.push(` ${built.text} `)
      })
      return { node, path, text: parts.join('').replace(/\s+/gu, ' ').trim(), children }
    }
    return tree ? build(tree, `/${tree.key ?? '#0'}`) : null
  }

  function controlState(node: ComponentNode, path: string): ControlState | undefined {
    return controls.get(`${node.type}${path}`)
  }

  function matches(item: Drawn, query: PanelQuery): boolean {
    const { node } = item
    if (query.type !== undefined && node.type !== query.type) return false
    if (query.role !== undefined && roleOf(node) !== query.role) return false
    if (query.text !== undefined && !matchesText(item.text, query.text)) return false
    if (query.label !== undefined) {
      const label = typeof node.props.label === 'string' ? node.props.label : node.props.title
      if (!matchesText(typeof label === 'string' ? label : undefined, query.label)) return false
    }
    if (query.testId !== undefined && !keyMatches(node.key, query.testId)) return false
    return true
  }

  const located = new WeakMap<PanelElement, string>()
  function element(item: Drawn): PanelElement {
    const made: PanelElement = Object.freeze({
      type: item.node.type,
      key: item.node.key ?? '',
      props: Object.freeze(plainProps(item.node)),
      text: item.text,
    })
    located.set(made, item.path)
    return made
  }

  function search(query: PanelQuery): Drawn[] {
    const found: Drawn[] = []
    // Innermost: a match none of whose descendants match.
    const visit = (item: Drawn): boolean => {
      let below = false
      for (const child of item.children) below = visit(child) || below
      if (below) return true
      if (matches(item, query)) {
        found.push(item)
        return true
      }
      return false
    }
    const root = drawn()
    if (root) visit(root)
    return found
  }

  function searchAll(query: PanelQuery): Drawn[] {
    const found: Drawn[] = []
    const visit = (item: Drawn) => {
      if (matches(item, query)) found.push(item)
      item.children.forEach(visit)
    }
    const root = drawn()
    if (root) visit(root)
    return found
  }

  function resolve(target: PanelTarget): Located {
    const path = located.get(target as PanelElement)
    if (path !== undefined) {
      const type = (target as PanelElement).type
      const found = searchAll({ type }).find((item) => item.path === path)
      if (!found) throw new Error(`That ${type} is no longer drawn.`)
      return { node: found.node, path }
    }
    const found = search(target as PanelQuery)[0]
    if (!found) throw new Error(`Nothing drawn matches ${describeQuery(target as PanelQuery)}.`)
    return { node: found.node, path: found.path }
  }

  /** The Board and Lane a card at `path` is drawn in. */
  function boardOf(path: string): { board: ComponentNode; lanes: ComponentNode[]; from: ComponentNode } | null {
    const lanePath = path.slice(0, path.lastIndexOf('/'))
    const boardPath = lanePath.slice(0, lanePath.lastIndexOf('/'))
    const board = searchAll({ type: 'Board' }).find((item) => item.path === boardPath)
    const from = searchAll({ type: 'Lane' }).find((item) => item.path === lanePath)
    if (!board || !from) return null
    const lanes = board.node.children.filter(
      (child): child is ComponentNode => typeof child === 'object' && child.type === 'Lane',
    )
    return { board: board.node, lanes, from: from.node }
  }

  /** The node drawn at a path, or null. */
  function nodeAt(path: string): ComponentNode | null {
    return searchAll({}).find((item) => item.path === path)?.node ?? null
  }

  /** The Menu a target opens: the Menu itself, its button, or the card whose context menu it is. */
  function menuFor(at: Located): ComponentNode {
    if (at.node.type === 'Menu') return at.node
    if (at.node.type === 'Button' || at.node.type === 'IconButton') {
      const parent = nodeAt(at.path.slice(0, at.path.lastIndexOf('/')))
      if (parent?.type === 'Menu') return parent
      throw new Error(`This ${at.node.type} opens no menu.`)
    }
    if (at.node.type === 'BoardCard' || at.node.type === 'ListItem') {
      if (at.node.props.disabled === true) throw new Error(`This ${at.node.type} is disabled.`)
      const menu = at.node.children.find(
        (child): child is ComponentNode =>
          typeof child === 'object' &&
          child.type === 'Menu' &&
          !(child as ComponentNode).children.some(
            (each) => typeof each === 'object' && (each.type === 'Button' || each.type === 'IconButton'),
          ),
      )
      if (!menu) throw new Error(`This ${at.node.type} has no context menu.`)
      return menu
    }
    throw new Error(
      `choose takes a Menu, its Button or IconButton, a BoardCard or a ListItem; this is a ${at.node.type}.`,
    )
  }

  function need(at: Located, types: string[], act: string): void {
    if (!types.includes(at.node.type)) throw new Error(`${act} takes a ${types.join(', ')}; this is a ${at.node.type}.`)
    if (at.node.props.disabled === true) throw new Error(`This ${at.node.type} is disabled.`)
  }

  function change(at: Located, next: unknown, args: unknown[]): void {
    const control = componentValueControl(at.node.type)!
    const callback = callbackOf(at.node, control.change)
    const state = controlState(at.node, at.path)!
    if (at.node.props[control.value] !== undefined && !callback)
      throw new Error(`This ${at.node.type} shows the panel's value and takes no edits (it has no ${control.change}).`)
    state.local = next
    state.sent += 1
    dispatch(callback, args, state.sent)
    // A switched tab or a closed Collapsible unmounts what it held; an opened one draws its controls afresh.
    if (at.node.type === 'Tabs' || at.node.type === 'Collapsible') syncControls()
  }

  const plainTree = (node: ComponentNode): PanelTreeNode => ({
    type: node.type,
    ...(node.key === undefined ? {} : { key: node.key }),
    props: plainProps(node),
    // Adjacent texts are one run of text on screen (`{count} clicks`), and one string here.
    children: node.children.reduce<Array<PanelTreeNode | string>>((out, child) => {
      const last = out.length - 1
      if (typeof child === 'string' && typeof out[last] === 'string') out[last] += child
      else
        out.push(
          typeof child === 'string'
            ? child
            : child.type === 'Unsupported'
              ? { type: 'Unsupported', props: { ...child.props }, children: [] }
              : plainTree(child as ComponentNode),
        )
      return out
    }, []),
  })

  const view: PanelControls = {
    find: (query) => {
      const found = search(query)[0]
      return found ? element(found) : null
    },
    findAll: (query) => searchAll(query).map(element),
    press: (target) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Button', 'IconButton', 'Link', 'ListItem', 'BoardCard'], 'press')
        if (nodeAt(at.path.slice(0, at.path.lastIndexOf('/')))?.type === 'Menu')
          throw new Error(`This ${at.node.type} opens a menu: choose from it with choose(target, item).`)
        if (at.node.type !== 'BoardCard') host.grantGesture()
        const callback = callbackOf(at.node, 'onPress')
        const href = at.node.props.href
        if (!callback && at.node.type === 'Link' && typeof href === 'string') host.openUrl(href)
        else if (!callback) throw new Error(`This ${at.node.type} has no onPress.`)
        dispatch(callback, [])
      }),
    choose: (target, wanted) =>
      host.act(() => {
        const at = resolve(target)
        const menu = menuFor(at)
        const trigger = menu.children.find(
          (child): child is ComponentNode =>
            typeof child === 'object' && (child.type === 'Button' || child.type === 'IconButton'),
        )
        if (trigger?.props.disabled === true) throw new Error(`The ${trigger.type} that opens this menu is disabled.`)
        const items = menu.children.filter(
          (child): child is ComponentNode => typeof child === 'object' && child.type === 'MenuItem',
        )
        const item = items.find((each) => matchesText(String(each.props.label ?? ''), wanted))
        if (!item) {
          const labels = items.map((each) => JSON.stringify(each.props.label)).join(', ') || 'nothing'
          throw new Error(`The menu "${String(menu.props.label)}" has no item ${String(wanted)}; it holds ${labels}.`)
        }
        if (item.props.disabled === true) throw new Error(`The item "${String(item.props.label)}" is disabled.`)
        const callback = callbackOf(item, 'onSelect')
        if (!callback) throw new Error(`The item "${String(item.props.label)}" has no onSelect, so it is disabled.`)
        host.grantGesture()
        dispatch(callback, [])
      }),
    dismiss: (target) =>
      host.act(() => {
        const at = resolve(target)
        if (at.node.type !== 'Dialog' && at.node.type !== 'Drawer')
          throw new Error(`dismiss takes a Dialog or a Drawer; this is a ${at.node.type}.`)
        const state = controlState(at.node, at.path)!
        if (state.local !== true) throw new Error(`This ${at.node.type} is not open.`)
        const callback = callbackOf(at.node, 'onClose')
        if (!callback) throw new Error(`This ${at.node.type} has no onClose, so BuildDog does not draw it.`)
        state.local = false
        state.sent += 1
        dispatch(callback, [], state.sent)
        syncControls()
      }),
    confirm: (target) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Dialog'], 'confirm')
        if (controlState(at.node, at.path)?.local !== true) throw new Error('This Dialog is not open.')
        const callback = callbackOf(at.node, 'onConfirm')
        if (!callback || typeof at.node.props.confirmLabel !== 'string')
          throw new Error('This Dialog draws no confirm button: it needs a confirmLabel and an onConfirm.')
        // The panel words the dialog's buttons, so BuildDog grants no gesture for a confirm.
        dispatch(callback, [])
      }),
    setDateTime: (target, at) =>
      host.act(() => {
        const located = resolve(target)
        need(located, ['DateTimeInput'], 'setDateTime')
        if (at !== null) {
          if (!Number.isInteger(at)) throw new Error('setDateTime takes a moment in whole milliseconds, or null.')
          const date = new Date(at)
          if (Number.isNaN(date.getTime())) throw new Error('setDateTime takes a moment that a Date can hold.')
          // The day and time fields set a day and a minute, in the zone of the person's machine.
          if (date.getSeconds() !== 0 || date.getMilliseconds() !== 0)
            throw new Error("BuildDog's fields set a day and a minute: this moment is not on a whole minute.")
        }
        // The moment is brought inside min and max, rounded inward to the whole
        // minute, since the fields can reach only whole minutes.
        const { min, max } = located.node.props
        const low = typeof min === 'number' ? Math.ceil(min / 60_000) * 60_000 : undefined
        const high = typeof max === 'number' ? Math.floor(max / 60_000) * 60_000 : undefined
        if (at !== null && low !== undefined && high !== undefined && low > high)
          throw new Error(
            "No whole minute lies between this DateTimeInput's min and max, so BuildDog refuses every moment.",
          )
        let next = at
        if (next !== null && low !== undefined && next < low) next = low
        if (next !== null && high !== undefined && next > high) next = high
        if (controlState(located.node, located.path)?.local === next) return
        change(located, next, [next])
      }),
    move: (target, to) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['BoardCard'], 'move')
        if (at.node.props.draggable !== true) throw new Error('This BoardCard is not draggable.')
        const place = boardOf(at.path)
        if (!place) throw new Error('This BoardCard is not in a Lane of a Board.')
        const { board, lanes, from } = place
        const toLaneId = to.toLaneId ?? String(from.props.id)
        const lane = lanes.find((each) => each.props.id === toLaneId)
        if (!lane) throw new Error(`This Board has no lane "${toLaneId}".`)
        if (lane.props.acceptsDrop === false) throw new Error(`The lane "${toLaneId}" takes no drops (acceptsDrop).`)
        const cardId = String(at.node.props.id)
        const others = lane.children.filter(
          (child) =>
            typeof child === 'object' && child.type === 'BoardCard' && (child as ComponentNode).props.id !== cardId,
        ).length
        if (!Number.isInteger(to.index) || to.index < 0 || to.index > others)
          throw new Error(`The lane "${toLaneId}" takes an index from 0 to ${others}.`)
        const callback = callbackOf(board, 'onMove')
        if (!callback) throw new Error('This Board has no onMove.')
        const fromLaneId = String(from.props.id)
        const here = from.children
          .filter((child): child is ComponentNode => typeof child === 'object' && child.type === 'BoardCard')
          .findIndex((child) => child.props.id === cardId)
        // A move to where the card already is, is no move: BuildDog sends nothing.
        if (toLaneId === fromLaneId && to.index === here) return
        dispatch(callback, [{ cardId, fromLaneId, toLaneId, index: to.index }])
      }),
    pick: (target, choice) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['AgentPicker'], 'pick')
        const state = controlState(at.node, at.path)!
        const callback = callbackOf(at.node, 'onChange')
        if (!callback)
          throw new Error('This AgentPicker has no onChange, so BuildDog draws it disabled and it takes no choice.')
        // The choice is stored as one string, so it is decoded before its runtime is read.
        const current = typeof state.local === 'string' ? (JSON.parse(state.local) as { cli?: string }).cli : undefined
        const runtime = host.chatRuntimes.find((each) => each.id === choice.cli)
        if (!runtime || (!runtime.available && runtime.id !== current))
          throw new Error(`BuildDog's picker does not list "${choice.cli}" here.`)
        if (choice.model !== undefined && !runtime.models.some((model) => model.id === choice.model))
          throw new Error(`BuildDog's picker lists no model "${choice.model}" for ${runtime.label}.`)
        const next = {
          cli: choice.cli,
          ...(choice.model === undefined ? {} : { model: choice.model }),
          ...(choice.effort === undefined ? {} : { effort: choice.effort }),
        }
        // The window compares a choice by its value, as one string.
        state.local = JSON.stringify(next)
        state.sent += 1
        dispatch(callback, [next], state.sent)
      }),
    saveSecret: (target) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['SecretField'], 'saveSecret')
        dispatch(callbackOf(at.node, 'onSaved'), [])
      }),
    type: (target, text, typing = {}) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Input', 'Textarea'], 'type')
        const state = controlState(at.node, at.path)!
        let value = typing.replace ? '' : String(state.local ?? '')
        if (typing.replace) change(at, value, [value])
        for (const character of text) {
          value += character
          change(at, value, [value])
        }
        if (typing.submit) {
          const submit = callbackOf(at.node, 'onSubmit')
          if (!submit) throw new Error(`This ${at.node.type} has no onSubmit.`)
          dispatch(submit, [value])
        }
      }),
    submit: (target) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Input', 'Textarea'], 'submit')
        const submit = callbackOf(at.node, 'onSubmit')
        if (!submit) throw new Error(`This ${at.node.type} has no onSubmit.`)
        dispatch(submit, [String(controlState(at.node, at.path)?.local ?? '')])
      }),
    toggle: (target) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Switch', 'Checkbox', 'Collapsible'], 'toggle')
        const next = controlState(at.node, at.path)?.local !== true
        change(at, next, [next])
      }),
    select: (target, value) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Select', 'RadioGroup', 'Tabs'], 'select')
        const choices =
          at.node.type === 'Tabs'
            ? at.node.children
                .filter((child): child is ComponentNode => typeof child === 'object' && child.type === 'Tab')
                .map((tab) => ({ value: tab.props.value, disabled: tab.props.disabled }))
            : ((at.node.props.options ?? []) as Array<{ value: string; disabled?: boolean }>)
        const choice = choices.find((each) => each.value === value)
        if (!choice) throw new Error(`This ${at.node.type} has no option "${value}".`)
        if (choice.disabled === true) throw new Error(`The option "${value}" is disabled.`)
        change(at, value, [value])
      }),
    slide: (target, value) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Slider'], 'slide')
        const min = typeof at.node.props.min === 'number' ? at.node.props.min : 0
        const max = typeof at.node.props.max === 'number' ? at.node.props.max : 100
        if (!(value >= min && value <= max)) throw new Error(`${value} is outside ${min}–${max}.`)
        change(at, value, [value])
      }),
    sort: (table, column) =>
      host.act(() => {
        const at = resolve(table)
        need(at, ['Table'], 'sort')
        const columns = (at.node.props.columns ?? []) as Array<{ key: string; sortable?: boolean }>
        if (!columns.some((each) => each.key === column && each.sortable === true))
          throw new Error(`The column "${column}" is not sortable.`)
        const sort = at.node.props.sort as { column: string; direction: string } | undefined
        const direction = sort?.column === column && sort.direction === 'asc' ? 'desc' : 'asc'
        dispatch(callbackOf(at.node, 'onSortChange'), [{ column, direction }])
      }),
    selectRows: (table, keys) =>
      host.act(() => {
        const at = resolve(table)
        need(at, ['Table'], 'selectRows')
        const mode = at.node.props.selectionMode ?? 'none'
        if (mode === 'none') throw new Error('This Table has no selection (selectionMode).')
        if (mode === 'single' && keys.length > 1) throw new Error('This Table selects one row at a time.')
        const rows = new Set(((at.node.props.rows ?? []) as Array<{ key: string }>).map((row) => row.key))
        const missing = keys.find((key) => !rows.has(key))
        if (missing !== undefined) throw new Error(`This Table has no row "${missing}".`)
        change(at, [...keys], [{ keys: [...keys] }])
      }),
    activateRow: (table, key) =>
      host.act(() => {
        const at = resolve(table)
        need(at, ['Table'], 'activateRow')
        dispatch(callbackOf(at.node, 'onRowAction'), [{ key }])
      }),
    loadMore: (table) =>
      host.act(() => {
        const at = resolve(table)
        need(at, ['Table'], 'loadMore')
        if (at.node.props.hasMore !== true) throw new Error('This Table has no more rows to load (hasMore).')
        dispatch(callbackOf(at.node, 'onLoadMore'), [])
      }),
    expand: (target, key) => host.act(() => toggleItem(target, key, true)),
    collapse: (target, key) => host.act(() => toggleItem(target, key, false)),
    selectItem: (target, key) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Tree', 'Timeline'], 'selectItem')
        if (at.node.type === 'Tree') treeItem(at, key)
        else if (!((at.node.props.items ?? []) as Array<{ key: string }>).some((item) => item.key === key))
          throw new Error(`This Timeline has no item "${key}".`)
        change(at, key, [{ key }])
      }),
    activateItem: (target, key) =>
      host.act(() => {
        const at = resolve(target)
        need(at, ['Tree'], 'activateItem')
        treeItem(at, key)
        dispatch(callbackOf(at.node, 'onAction'), [{ key }])
      }),
    valueOf(target) {
      const at = resolve(target)
      const state = controlState(at.node, at.path)
      if (!state) throw new Error(`A ${at.node.type} holds no value.`)
      if (at.node.type === 'AgentPicker') return typeof state.local === 'string' ? JSON.parse(state.local) : null
      return structuredClone(state.local)
    },
    rowsOf(table) {
      const at = resolve(table)
      if (at.node.type !== 'Table') throw new Error(`rowsOf takes a Table; this is a ${at.node.type}.`)
      return ((at.node.props.rows ?? []) as Array<{ key: string }>).map((row) => row.key)
    },
    expandedOf(target) {
      const at = resolve(target)
      if (at.node.type !== 'Tree') throw new Error(`expandedOf takes a Tree; this is a ${at.node.type}.`)
      return [...expandedOf(at)]
    },
    tree: () => (tree ? plainTree(tree) : null),
  }

  function treeItem(
    at: Located,
    key: string,
  ): { key: string; hasChildren?: boolean; children?: unknown[]; disabled?: boolean } {
    type Item = { key: string; hasChildren?: boolean; children?: Item[]; disabled?: boolean }
    const pending = [...((at.node.props.items ?? []) as Item[])]
    for (let item = pending.shift(); item; item = pending.shift()) {
      if (item.key === key) {
        if (item.disabled === true) throw new Error(`The item "${key}" is disabled.`)
        return item
      }
      pending.push(...(item.children ?? []))
    }
    throw new Error(`This Tree has no item "${key}".`)
  }

  function expandedOf(at: Located): Set<string> {
    const controlled = at.node.props.expanded
    if (Array.isArray(controlled)) return new Set(controlled as string[])
    let own = ownExpanded.get(at.path)
    if (!own) {
      const initial = at.node.props.defaultExpanded
      ownExpanded.set(at.path, (own = new Set(Array.isArray(initial) ? (initial as string[]) : [])))
    }
    return own
  }

  function toggleItem(target: PanelTarget, key: string, expanded: boolean): void {
    const at = resolve(target)
    need(at, ['Tree'], expanded ? 'expand' : 'collapse')
    const item = treeItem(at, key)
    if (!(item.hasChildren === true || (item.children?.length ?? 0) > 0))
      throw new Error(`The item "${key}" has no children.`)
    const open = expandedOf(at)
    if (open.has(key) === expanded) return
    if (!Array.isArray(at.node.props.expanded)) {
      if (expanded) open.add(key)
      else open.delete(key)
    }
    dispatch(callbackOf(at.node, 'onToggle'), [{ key, expanded }])
  }

  return {
    controls: view,
    draw(next) {
      tree = next
      syncControls()
    },
  }
}

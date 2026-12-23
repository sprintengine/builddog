import { componentValueControl, componentEditCallback } from '../../extension-sdk/src/components/catalog.js'
import type { ComponentChild, ComponentNode } from '../../extension-sdk/src/components/tree.js'
import { doorMergePathMatches, type ExtensionDoorMerge } from '../../extension-sdk/src/door-merge.js'
import type {
  ExtensionDoorNav,
  ExtensionDoorNavEventName,
  ExtensionDoorNavEvents,
} from '../../extension-sdk/src/door-nav.js'
import { doorServerTag, doorTagged, doorUntag, joinDoorNavs } from './door-nav-join.js'
import { surfaceChildInstance, type SurfaceDrawnNode } from './reader.js'
import type { SurfacePanelSession, SurfacePanelState } from './session.js'

// One door of an extension, merged from every server that the client reaches
// and that has the extension (docs/decisions/0002-one-door-for-each-extension.md).
// The client keeps one surface session for each server, each with its own
// subscription, its own `/view` and its own numbered edits, and this layer
// draws one tree over them. It is the same for the desktop window, the browser
// tab and the phone, and it holds no words of its own.
//
// The rules, as this layer applies them:
//
// - The lead server gives the layout. It is the client's own machine when that
//   has drawn the door, and otherwise the first server that drew it. A server
//   whose layout differs from the lead's (its components are not the same, as
//   during an update) is left out, and the reason goes to `warn`.
// - A list that the door declares in `merge.lists` is joined: where the lead's
//   tree draws a template from a matching path, the items of every server are
//   drawn there, the lead's first. Each item is the subtree that its own
//   server drew, against its own data and its own `/view`. Its key and a
//   BoardCard's id carry the server, so two servers' `t1` never meet.
// - A press is item-scoped when it comes from inside a joined item, or from
//   inside an overlay, and it goes to that one server. Every other press
//   belongs to the whole door: it goes to every server, to the control at the
//   same place in that server's tree, and each server acts on its own records
//   only. Only the lead's copy of a door-wide press carries the window's
//   gesture, so that a link or a chat opens once.
// - A Board's move is a door-wide control that reports an item: it goes to the
//   server of the card that moved, and the card stays on that server.
// - A value that the door declares in `merge.sum` is added up: a prop of a
//   door-wide node that is bound straight to a matching path shows the sum of
//   every server's value there.
// - A door-wide value control (an Input's value, a Switch's checked) shows the
//   value of the server that changed it last, so that a server that clears a
//   draft or sets back a switch is seen. Where the control only writes its
//   value in the viewer's own data, the layer writes that value on the other
//   servers too, so that what reads it there (a condition, an action's
//   context) reads the same value.
// - An overlay (a Dialog or a Drawer) outside the joined items is drawn from
//   one server: the one whose item was pressed last, or whose sidebar row was
//   chosen, and otherwise the lead.
// - The sidebar joins every server's `/nav`. A row whose id the door declares
//   in `merge.rows` belongs to the whole door: it is shown once, at the top,
//   and choosing it goes to every server. Every other row belongs to the
//   machine that lists it, even when another machine lists the same id: it is
//   grouped under its machine's name, with an id that carries the server, and
//   choosing it shows that machine's surface alone until a door-wide row is
//   chosen again.
// - The door owns the row that is chosen. It keeps every server on it: a
//   server that opens on another row, or moves to one by itself, is sent the
//   chosen row again, and its items are left out until it is there. When the
//   server that the person acted on last moves to one of its own rows (as
//   after it made a new feature), the door follows it.
// - Two servers' items in a joined list whose words are the same, such as two
//   "Add to app" buttons, each name their machine.
// - A door that declares no merge is still one door: each machine's rows are
//   grouped under its name, and the surface of the machine whose row was
//   chosen last is drawn, the lead's until one is.
// - A server that is away keeps its last items, drawn dimmed and without
//   presses, until it comes back. One that the client stops reaching
//   altogether stays so until the door closes.
// - With one server, the door is that server's surface, untouched.

/** One server that has the door, as the client hands it in. */
export type MergedDoorServer = {
  /** What names the server from one moment to the next: its route, or its environment id. */
  key: string
  /** The machine's name, as the client shows it: the sidebar's heading for its rows. */
  name: string
  /** The session over that server's subscription. The layer closes it once it is let go. */
  session: SurfacePanelSession
  /** The client's own machine, which leads whenever it has drawn the door. */
  own?: boolean
}

/** The sentences that the layer puts together, in the client's own words. */
export type MergedDoorWords = {
  /** A sidebar heading for a machine's own section of rows: "Features on mac-mini". */
  onMachine(label: string, machine: string): string
}

export type MergedDoorOptions = {
  /** What the door's extension.json declares as joined and added up; null for a door that declares nothing. */
  merge: ExtensionDoorMerge | null
  words: MergedDoorWords
  /** The client's diagnostics log. */
  warn?: (message: string) => void
}

export type MergedDoorSession = SurfacePanelSession & {
  /** The servers that have the door now. One that is left out is closed, and its last items stay, dimmed. */
  setServers(servers: readonly MergedDoorServer[]): void
}

/** The prop that marks a joined item of a server that is away: drawn dimmed, and it takes no press. */
export const MERGED_AWAY_PROP = '$away'

/** The overlays outside the joined items that are drawn from one server. */
const OVERLAYS: ReadonlySet<string> = new Set(['Dialog', 'Drawer'])

/** A press that the layer sends to the control at the same place in every server's tree. */
const DOOR_WIDE = '*'
/** What sets an overlay's door-wide close apart from the lead's own callbacks. */
const OVERLAY_CLOSE = 'close.'

type Record_ = {
  key: string
  /** The short tag that the server's keys, ids and callbacks carry in the merged tree. */
  tag: string
  name: string
  own: boolean
  session: SurfacePanelSession | null
  stop: (() => void) | null
  state: SurfacePanelState | null
  /** The order in which servers first drew the door. */
  answered: number
  /** The layout pair that a warning was given for, so that each is said once. */
  warned: string | null
}

/** What one server's tree holds, by instance. */
type Indexed = {
  nodes: Map<string, ComponentNode>
  /** Callback ids by `instance#prop`. */
  callbacks: Map<string, string>
}

/** A door-wide callback of the merged tree: where it is drawn, and on what. */
type DoorWideCallback = { instance: string; prop: string; type: string }

/** A Board of the merged tree: its lanes' cards in the order drawn, each with its server's tag and its own id. */
type MergedBoard = { instance: string; lanes: Map<string, { tag: string; id: string }[]> }

/** The items whose words name what they do: a press control's text, or a list item's title. */
const WORDED_TEXT: ReadonlySet<string> = new Set(['Button', 'Link'])
const WORDED_TITLE: ReadonlySet<string> = new Set(['ListItem'])

/** The words of a joined item that the person tells it by, or null for an item that has none. */
function wordsOf(node: ComponentNode): string | null {
  if (WORDED_TEXT.has(node.type)) return typeof node.children[0] === 'string' ? node.children[0] : null
  if (WORDED_TITLE.has(node.type)) return typeof node.props.title === 'string' ? node.props.title : null
  return null
}

/** The item with other words in their place. */
function withWords(node: ComponentNode, said: string): ComponentNode {
  if (WORDED_TEXT.has(node.type)) return { ...node, children: [said, ...node.children.slice(1)] }
  return { ...node, props: { ...node.props, title: said } }
}

const isNode = (child: ComponentChild | null | undefined): child is ComponentNode =>
  typeof child === 'object' && child !== null && Array.isArray((child as ComponentNode).children)

const callbackId = (value: unknown): string | null =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { $callback?: unknown }).$callback === 'string' &&
  Object.keys(value).length === 1
    ? (value as { $callback: string }).$callback
    : null

/** A callback of the merged tree: the server's tag, or `*` for the whole door, then the server's own id. */
const callbackFor = (scope: string, id: string): { $callback: string } => ({ $callback: `${scope}|${id}` })

function parseCallback(value: string): { scope: string; id: string } | null {
  const at = value.indexOf('|')
  return at <= 0 ? null : { scope: value.slice(0, at), id: value.slice(at + 1) }
}

const matchesAny = (patterns: readonly string[] | undefined, path: string | undefined): boolean =>
  path !== undefined && (patterns ?? []).some((pattern) => doorMergePathMatches(pattern, path))

/** Walks a server's tree, naming each instance as the reader does, and indexes its nodes and callbacks. */
function indexTree(tree: ComponentNode, drawn: ReadonlyMap<string, SurfaceDrawnNode>): Indexed {
  const nodes = new Map<string, ComponentNode>()
  const callbacks = new Map<string, string>()
  const visit = (node: ComponentNode, instance: string): void => {
    nodes.set(instance, node)
    for (const [prop, value] of Object.entries(node.props)) {
      const id = callbackId(value)
      if (id !== null) callbacks.set(`${instance}#${prop}`, id)
    }
    const items = drawn.get(instance)?.list !== undefined
    for (const child of node.children)
      if (isNode(child) && child.key !== undefined) visit(child, surfaceChildInstance(instance, child.key, items))
  }
  visit(tree, surfaceChildInstance(null, tree.key ?? 'root', false))
  return { nodes, callbacks }
}

const indexes = new WeakMap<object, Indexed>()

/** A server's index, made once for each view that it draws. */
function indexOf(state: SurfacePanelState): Indexed | null {
  const view = state.view
  if (!view?.ok || !isNode(view.tree)) return null
  let made = indexes.get(view)
  if (!made) {
    made = indexTree(view.tree, state.drawn)
    indexes.set(view, made)
  }
  return made
}

const away = (record: Record_): boolean => record.session === null || record.state?.unavailable != null

const drawsDoor = (record: Record_): boolean => Boolean(record.state?.view?.ok && isNode(record.state.view.tree))

export function createMergedDoorSession(
  options: MergedDoorOptions,
  initial: readonly MergedDoorServer[] = [],
): MergedDoorSession {
  const { words } = options
  const merge =
    options.merge && ((options.merge.lists?.length ?? 0) > 0 || (options.merge.sum?.length ?? 0) > 0)
      ? options.merge
      : null
  const listeners = new Set<() => void>()
  let records: Record_[] = []
  let answeredCount = 0
  let closed = false
  /** The server whose sidebar row was chosen: its surface alone is drawn. Null for the whole door. */
  let focus: string | null = null
  /** The server whose overlays are drawn, by its tag. */
  let overlayServer: string | null = null
  /** The newest refusal from any server, and the server's state that it came with. */
  let refused: string | null = null
  /** When each server last changed each door-wide value control, by `tag instance`. */
  const valueSeen = new Map<string, { text: string; at: number }>()
  /** The value that the layer last wrote on a server for a door-wide value control, by `tag instance`. */
  const valueSent = new Map<string, string>()
  let clock = 0
  /** The row of the sidebar that the person chose, as the merged list names it; null until there is one. */
  let chosen: string | null = null
  /** The row that the layer last sent each server to bring it onto the chosen one, by tag. */
  const rowSent = new Map<string, string>()
  /** The servers that a press of the person's went to, whose answer may move their own row, by tag. */
  const acted = new Set<string>()
  /** The viewer of each server's snapshot when its row was last looked at, by tag: a new one is a fresh snapshot. */
  const seenRun = new Map<string, string>()
  /** What the layer sends the servers once the state is drawn: the rows and the values that keep them as one. */
  const queued: Array<() => void> = []
  let computing = false
  let again = false
  /** The ids of the sidebar rows that the door declares as belonging to the whole door. */
  const wideRows: ReadonlySet<string> = new Set(merge?.rows ?? [])

  // What the last merged tree drew: its door-wide callbacks, the item-scoped ones, and its boards.
  let doorWide = new Map<string, DoorWideCallback>()
  let itemScoped = new Set<string>()
  let boards = new Map<string, MergedBoard>()
  /** How the last state was drawn: one server's tree whole, by its tag, or the merge of several. */
  let drawnFrom: { kind: 'one'; tag: string } | { kind: 'merged' } | null = null
  /** The tags of the servers whose rows the sidebar joined, null while it shows one server's own list. */
  let navJoined: { doorWide: Set<string> } | null = null

  let state: SurfacePanelState = {
    view: null,
    revision: 0,
    run: '',
    unavailable: null,
    refused: null,
    pendingEdits: [],
    nav: null,
    drawn: new Map(),
    layout: '',
  }

  const byTag = (tag: string): Record_ | undefined => records.find((record) => record.tag === tag)

  /** The lead: the client's own machine once it drew the door, else the first that drew it and is here. */
  function lead(): Record_ | null {
    const drawing = records.filter(drawsDoor)
    if (drawing.length === 0) return null
    const own = drawing.find((record) => record.own && !away(record))
    if (own) return own
    const order = [...drawing].sort((a, b) => a.answered - b.answered)
    return order.find((record) => !away(record)) ?? order[0]!
  }

  /** The servers that the door is drawn from: the lead, and every other that drew the same layout. */
  function members(first: Record_): Record_[] {
    const out = [first]
    for (const record of records) {
      if (record === first || !drawsDoor(record)) continue
      const theirs = record.state!.layout
      const leads = first.state!.layout
      if (theirs === leads) {
        record.warned = null
        out.push(record)
        continue
      }
      const pair = `${leads}\n${theirs}`
      if (record.warned !== pair) {
        record.warned = pair
        // not-copy: A line for the client's diagnostics log, which no person reads in the door.
        options.warn?.(
          `the door on ${record.name} is left out, since its layout differs from the one on ${first.name}; the extension may be at another version there`,
        )
      }
    }
    // The lead's items come first, and then each server's in the order that the client lists them.
    return [first, ...records.filter((record) => out.includes(record) && record !== first)]
  }

  function emit(next: Omit<SurfacePanelState, 'revision'>): void {
    state = { ...next, revision: state.revision + 1 }
    for (const listener of [...listeners]) listener()
  }

  /** The whole tree of one server, its callbacks scoped to it, and its keys as they are. */
  function scopeWhole(record: Record_, node: ComponentNode): ComponentNode {
    return scopeNode(node, record, { item: false, tagIds: false, dim: false })
  }

  /**
   * A subtree of one server's, for the merged tree: each callback scoped to
   * that server, a BoardCard's id tagged when ids are, and the whole made
   * inert and dimmed when the server is away.
   */
  function scopeNode(
    node: ComponentNode,
    record: Record_,
    how: { item: boolean; tagIds: boolean; dim: boolean },
  ): ComponentNode {
    const props: Record<string, unknown> = {}
    for (const [prop, value] of Object.entries(node.props)) {
      const id = callbackId(value)
      if (id === null) {
        props[prop] = value
        continue
      }
      // A dimmed item takes no press.
      if (how.dim) continue
      const scoped = callbackFor(record.tag, id)
      if (how.item) itemScoped.add(scoped.$callback)
      props[prop] = scoped
    }
    if (node.type === 'BoardCard' && typeof props.id === 'string' && how.tagIds)
      props.id = doorTagged(record.tag, props.id)
    if (how.dim && node.type === 'BoardCard') props.draggable = false
    const children = node.children.map((child) => (isNode(child) ? scopeNode(child, record, how) : child))
    return { ...node, props, children }
  }

  /**
   * The items of a joined list, where two servers' items say the same words:
   * each of those names its machine, so that the person can tell two "Add to
   * app" buttons apart.
   */
  function nameMachines(joined: readonly { record: Record_; node: ComponentNode }[]): ComponentNode[] {
    const servers = new Map<string, Set<string>>()
    for (const { record, node } of joined) {
      const said = wordsOf(node)
      if (said === null) continue
      const tags = servers.get(said) ?? new Set<string>()
      tags.add(record.tag)
      servers.set(said, tags)
    }
    return joined.map(({ record, node }) => {
      const said = wordsOf(node)
      if (said === null || (servers.get(said)?.size ?? 0) < 2) return node
      return withWords(node, words.onMachine(said, record.name))
    })
  }

  /** The merged tree: the lead's layout, with joined lists, sums, and door-wide presses. */
  function composeMerged(first: Record_, all: Record_[]): ComponentNode | null {
    const indexed = new Map<Record_, Indexed>()
    for (const record of all) {
      const index = indexOf(record.state!)
      if (index) indexed.set(record, index)
    }
    const overlayFrom = (overlayServer !== null && all.find((record) => record.tag === overlayServer)) || first
    const leadDrawn = first.state!.drawn

    const walk = (node: ComponentNode, instance: string): ComponentNode | null => {
      if (OVERLAYS.has(node.type)) {
        const theirs = overlayFrom === first ? node : indexed.get(overlayFrom)?.nodes.get(instance)
        if (!theirs) return null
        const scoped = scopeNode(theirs, overlayFrom, { item: false, tagIds: false, dim: false })
        // Closing an overlay closes it on every server, so that one left open elsewhere never comes back later.
        const close = callbackId(theirs.props.onClose)
        if (close === null) return scoped
        const wide = callbackFor(DOOR_WIDE, `${OVERLAY_CLOSE}${close}`)
        doorWide.set(wide.$callback, { instance, prop: 'onClose', type: node.type })
        return { ...scoped, props: { ...scoped.props, onClose: wide } }
      }
      const drawn = leadDrawn.get(instance)
      const props: Record<string, unknown> = {}
      for (const [prop, value] of Object.entries(node.props)) {
        const id = callbackId(value)
        if (id === null) {
          props[prop] = value
          continue
        }
        const scoped = callbackFor(DOOR_WIDE, id)
        doorWide.set(scoped.$callback, { instance, prop, type: node.type })
        props[prop] = scoped
      }
      // A value that the door adds up shows the sum of every server's value at the same place.
      let text: string | null = null
      for (const [prop, path] of Object.entries(drawn?.bound ?? {})) {
        if (!matchesAny(merge?.sum, path)) continue
        let sum = 0
        let any = false
        for (const record of all) {
          const theirs = indexed.get(record)?.nodes.get(instance)
          const value = prop === 'text' ? Number(theirs?.children[0]) : theirs?.props[prop]
          if (typeof value === 'number' && Number.isFinite(value)) {
            sum += value
            any = true
          }
        }
        if (!any) continue
        if (prop === 'text') text = String(sum)
        else props[prop] = sum
      }
      // A door-wide value control shows the value of the server that changed it last.
      const control = componentValueControl(node.type)
      if (control) {
        let newest = { at: -1, value: props[control.value] as unknown }
        for (const record of all) {
          const theirs = indexed.get(record)?.nodes.get(instance)
          if (!theirs) continue
          const value: unknown = theirs.props[control.value]
          const key = `${record.tag} ${instance}`
          const textOf = JSON.stringify(value) ?? 'undefined'
          let seen = valueSeen.get(key)
          if (!seen || seen.text !== textOf) {
            seen = { text: textOf, at: seen ? (clock += 1) : 0 }
            valueSeen.set(key, seen)
          }
          if (seen.at > newest.at) newest = { at: seen.at, value }
        }
        if (newest.value === undefined) delete props[control.value]
        else props[control.value] = newest.value
        // A server that holds another value is given the newest, where the control only writes it there.
        const newestText = JSON.stringify(newest.value) ?? 'undefined'
        for (const record of all) {
          const theirs = indexed.get(record)?.nodes.get(instance)
          const writes = record.state!.drawn.get(instance)?.writesOnly
          if (!theirs || !writes || !record.session || away(record)) continue
          const key = `${record.tag} ${instance}`
          if ((JSON.stringify(theirs.props[control.value]) ?? 'undefined') === newestText) {
            valueSent.delete(key)
            continue
          }
          const id = indexed.get(record)?.callbacks.get(`${instance}#${writes}`)
          if (!id || valueSent.get(key) === newestText) continue
          valueSent.set(key, newestText)
          const session = record.session
          const value = newest.value
          queued.push(() => {
            if (record.session === session) session.dispatch(id, [value])
          })
        }
      }
      // A control's edits are answered by every server that it went to, so the newest answer stands.
      const edit = componentEditCallback(node.type)
      if (edit !== null) {
        let newest = typeof props.$edit === 'number' ? props.$edit : 0
        for (const record of all) {
          const theirs = indexed.get(record)?.nodes.get(instance)?.props.$edit
          if (typeof theirs === 'number' && theirs > newest) newest = theirs
        }
        if (newest > 0) props.$edit = newest
      }

      let children: ComponentChild[]
      if (drawn?.list !== undefined && matchesAny(merge?.lists, drawn.list)) {
        const joined: { record: Record_; node: ComponentNode }[] = []
        for (const record of all) {
          const theirs = indexed.get(record)?.nodes.get(instance)
          if (!theirs) continue
          const dim = away(record)
          for (const item of theirs.children) {
            if (!isNode(item)) continue
            const scoped = scopeNode(item, record, { item: true, tagIds: true, dim })
            joined.push({
              record,
              node: {
                ...scoped,
                ...(item.key === undefined ? {} : { key: doorTagged(record.tag, item.key) }),
                ...(dim ? { props: { ...scoped.props, [MERGED_AWAY_PROP]: true } } : {}),
              },
            })
          }
        }
        children = nameMachines(joined)
      } else {
        const items = drawn?.list !== undefined
        children = []
        for (const child of node.children) {
          if (!isNode(child)) {
            children.push(child)
            continue
          }
          const built = walk(child, surfaceChildInstance(instance, child.key ?? '', items))
          if (built) children.push(built)
        }
      }
      if (text !== null) children = [text, ...children.slice(1)]
      if (node.type === 'Board') {
        const lanes = new Map<string, { tag: string; id: string }[]>()
        for (const lane of children)
          if (isNode(lane) && typeof lane.props.id === 'string')
            lanes.set(
              lane.props.id,
              lane.children.filter(isNode).flatMap((card) => {
                const id = typeof card.props.id === 'string' ? doorUntag(card.props.id) : null
                return card.type === 'BoardCard' && id ? [{ tag: id.tag, id: id.raw }] : []
              }),
            )
        const onMove = callbackId(props.onMove)
        if (onMove) boards.set(onMove, { instance, lanes })
      }
      return { ...node, props, children }
    }
    const tree = first.state!.view!.ok ? first.state!.view!.tree : null
    return isNode(tree) ? walk(tree, surfaceChildInstance(null, tree.key ?? 'root', false)) : null
  }

  /** The sidebar of several servers: the rows of the whole door, then each machine's own under its name. */
  function joinNav(first: Record_, all: Record_[], shown: Record_ | null): ExtensionDoorNav | null {
    const lists = all.flatMap((record) =>
      record.state?.nav ? [{ record, source: { tag: record.tag, name: record.name, nav: record.state.nav } }] : [],
    )
    if (lists.length === 0) return null
    const lead = lists.find((each) => each.record === first)?.source ?? lists[0]!.source
    const joined = joinDoorNavs(
      lists.map((each) => each.source),
      lead,
      wideRows,
      words.onMachine,
    )
    const { items, doorWide: doorWideIds } = joined
    navJoined = { doorWide: doorWideIds }
    let selected: string | null = null
    if (merge) {
      if (chosen !== null && items.some((row) => row.id === chosen)) selected = chosen
    } else if (shown) {
      const own = shown.state?.nav?.selected ?? null
      selected = own === null ? null : doorWideIds.has(own) ? own : doorTagged(shown.tag, own)
    } else {
      const chosen = new Set(lists.map(({ source }) => source.nav.selected ?? null))
      const [only] = [...chosen]
      if (chosen.size === 1 && only !== null && only !== undefined && doorWideIds.has(only)) selected = only
    }
    return { items, selected, ...(joined.create ? { create: joined.create } : {}) }
  }

  /** Work out the state again, then send what keeps the servers as one. A change heard meanwhile runs it again. */
  function recompute(): void {
    if (closed) return
    if (computing) {
      again = true
      return
    }
    computing = true
    try {
      do {
        again = false
        compute()
      } while (again && !closed)
    } finally {
      computing = false
    }
    while (queued.length > 0 && !closed) queued.shift()!()
  }

  /**
   * Keep every server on the row that the person chose. With none chosen yet,
   * the door takes the lead's. A server on another row is sent the chosen row
   * once. The door follows a server only when its move answers the person's
   * own press there: it is the server that the person acted on last, a press
   * went to it, and its snapshot is the one that the press went to. A fresh
   * snapshot, from an attach, a reconnect or a retry, opens on the row that
   * the server remembers, and it is always brought back.
   */
  function settleRows(first: Record_, all: readonly Record_[]): void {
    const navOf = (record: Record_) => record.state?.nav ?? null
    if (chosen === null) {
      const selected = navOf(first)?.selected ?? null
      if (selected === null) return
      if (wideRows.has(selected)) chosen = selected
      else {
        chosen = doorTagged(first.tag, selected)
        focus = first.tag
      }
    }
    for (let round = 0; round < 3; round += 1) {
      const machineRow: { tag: string; raw: string } | null =
        chosen !== null && !wideRows.has(chosen) ? doorUntag(chosen) : null
      let followed = false
      for (const record of all) {
        const nav = navOf(record)
        if (!nav || away(record) || !record.session) continue
        if (machineRow && record.tag !== machineRow.tag) continue
        const want: string = machineRow ? machineRow.raw : chosen!
        const selected = nav.selected ?? null
        if (selected === want) {
          rowSent.delete(record.tag)
          continue
        }
        const fresh = seenRun.get(record.tag) !== record.state!.run
        if (fresh) acted.delete(record.tag)
        if (
          !fresh &&
          acted.has(record.tag) &&
          record.tag === overlayServer &&
          selected !== null &&
          !rowSent.has(record.tag)
        ) {
          chosen = wideRows.has(selected) ? selected : doorTagged(record.tag, selected)
          focus = wideRows.has(selected) ? null : record.tag
          acted.delete(record.tag)
          rowSent.clear()
          followed = true
          break
        }
        if (rowSent.get(record.tag) === want) continue
        rowSent.set(record.tag, want)
        const session = record.session
        queued.push(() => {
          if (record.session === session) session.navigate('nav.select', { id: want })
        })
      }
      if (!followed) break
    }
    for (const record of all) if (record.state?.view?.ok) seenRun.set(record.tag, record.state.run)
  }

  /** Whether a server shows the row that the person chose, so that its items belong in the door. */
  function onChosenRow(record: Record_): boolean {
    const nav = record.state?.nav
    if (!nav || chosen === null || !wideRows.has(chosen)) return true
    return (nav.selected ?? null) === chosen
  }

  function compute(): void {
    doorWide = new Map()
    itemScoped = new Set()
    boards = new Map()
    navJoined = null
    const first = lead()
    if (!first) {
      drawnFrom = null
      // Nothing is drawn yet: the sentence of the server that would lead, when it cannot be drawn.
      const own = records.find((record) => record.own) ?? records[0]
      const unavailable =
        records.length > 0 && records.every((record) => record.state?.unavailable != null)
          ? (own?.state?.unavailable ?? null)
          : null
      emit({ ...state, view: null, unavailable, refused, pendingEdits: [], nav: null, drawn: new Map(), layout: '' })
      return
    }
    const all = members(first)
    const run = all.map((record) => `${record.tag}=${record.state!.run}`).join(' ')
    const pendingEdits = [...new Set(all.flatMap((record) => record.state!.pendingEdits))]
    if (all.length === 1) {
      // One server: its own surface, as it drew it. Its row is what a second server is brought onto.
      const one = first.state!
      focus = null
      chosen = null
      rowSent.clear()
      drawnFrom = { kind: 'one', tag: first.tag }
      const tree = one.view!.ok ? one.view!.tree : null
      emit({
        ...one,
        view: one.view!.ok && isNode(tree) ? { ...one.view!, tree: scopeWhole(first, tree) } : one.view,
        run,
        refused,
      })
      return
    }
    if (merge) settleRows(first, all)
    const focused = focus === null ? null : (all.find((record) => record.tag === focus) ?? null)
    if (focus !== null && !focused) focus = null
    // A door that declares nothing draws the surface of the machine whose row was chosen, the lead's until one is.
    const shown = focused ?? (merge ? null : first)
    if (shown) {
      const own = shown.state!
      const tree = own.view!.ok ? own.view!.tree : null
      drawnFrom = { kind: 'one', tag: shown.tag }
      emit({
        view: own.view!.ok && isNode(tree) ? { ...own.view!, tree: scopeWhole(shown, tree) } : own.view,
        run,
        unavailable: own.unavailable,
        refused,
        pendingEdits,
        nav: joinNav(first, all, shown),
        drawn: own.drawn,
        layout: own.layout,
      })
      return
    }
    // A server that is not on the chosen row yet is left out until it is, so the door never mixes two rows.
    const together = all.filter(onChosenRow)
    if (together.length === 0) return
    const leads = together[0]!
    drawnFrom = { kind: 'merged' }
    const tree = composeMerged(leads, together)
    const leadView = leads.state!.view!
    const warnings = [
      ...new Set(together.flatMap((record) => (record.state!.view?.ok ? record.state!.view.warnings : []))),
    ]
    emit({
      view: leadView.ok ? { ok: true, tree, nodes: leadView.nodes, warnings } : leadView,
      run,
      // Every server is away: the door cannot take a press until one comes back.
      unavailable: together.every(away) ? (leads.state!.unavailable ?? null) : null,
      refused,
      pendingEdits,
      nav: joinNav(first, all, null),
      drawn: leads.state!.drawn,
      layout: leads.state!.layout,
    })
  }

  function heard(record: Record_): void {
    if (closed || !record.session) return
    const next = record.session.state()
    const before = record.state
    record.state = next
    if (next.view?.ok && record.answered === Number.POSITIVE_INFINITY) record.answered = answeredCount += 1
    // A refusal is said once, when it arrives.
    if (next.refused !== null && next.refused !== before?.refused) refused = next.refused
    recompute()
  }

  function setServers(servers: readonly MergedDoorServer[]): void {
    if (closed) {
      for (const server of servers) server.session.close()
      return
    }
    const next: Record_[] = []
    const taken = new Set<string>(records.map((record) => record.tag))
    for (const server of servers) {
      const held = records.find((record) => record.key === server.key)
      if (held) {
        if (held.session !== server.session) {
          held.stop?.()
          held.session?.close()
          held.session = server.session
          held.stop = null
        }
        held.name = server.name
        held.own = server.own === true
        next.push(held)
        continue
      }
      const tag = doorServerTag(server.key, taken)
      taken.add(tag)
      next.push({
        key: server.key,
        tag,
        name: server.name,
        own: server.own === true,
        session: server.session,
        stop: null,
        state: null,
        answered: Number.POSITIVE_INFINITY,
        warned: null,
      })
    }
    // A server that the client no longer reaches keeps what it drew, dimmed; one that never drew is let go.
    for (const record of records) {
      if (next.includes(record)) continue
      record.stop?.()
      record.stop = null
      record.session?.close()
      record.session = null
      if (drawsDoor(record)) next.push(record)
    }
    records = next
    for (const record of records) {
      if (!record.session || record.stop) continue
      const session = record.session
      record.stop = session.subscribe(() => {
        if (record.session === session) heard(record)
      })
      record.state = session.state()
      if (record.state.view?.ok && record.answered === Number.POSITIVE_INFINITY) record.answered = answeredCount += 1
    }
    recompute()
  }

  /** The members that a door-wide press goes to now. */
  function present(): Record_[] {
    const first = lead()
    return first ? members(first).filter((record) => record.session !== null) : []
  }

  /** Close what a server has open over or beside the page, as the person does, before another server's takes its place. */
  function closeOverlays(record: Record_): void {
    const index = record.session && !away(record) ? indexOf(record.state!) : null
    if (!index) return
    for (const [instance, node] of index.nodes) {
      const close = OVERLAYS.has(node.type) && node.props.open === true && index.callbacks.get(`${instance}#onClose`)
      if (close) record.session?.dispatch(close, [])
    }
  }

  /** A Board's move, which goes to the server of the card that moved, at its place among that server's cards. */
  function move(
    board: MergedBoard,
    args: readonly unknown[],
    extra: { edit?: number; gesture?: boolean } | undefined,
  ): boolean {
    const given = args[0] as { cardId?: unknown; toLaneId?: unknown; index?: unknown } | undefined
    const card = typeof given?.cardId === 'string' ? doorUntag(given.cardId) : null
    const record = card ? byTag(card.tag) : undefined
    // A card that carries no server is on a board whose lanes are not joined: its move belongs to the whole door.
    if (!card || !record) return false
    if (!record.session || typeof given?.toLaneId !== 'string') return true
    const index = indexOf(record.state!)
    const id = index?.callbacks.get(`${board.instance}#onMove`)
    if (!id) return true
    const lane = (board.lanes.get(given.toLaneId) ?? []).filter(
      (each) => !(each.tag === card.tag && each.id === card.raw),
    )
    const at = typeof given.index === 'number' ? Math.max(0, Math.min(given.index, lane.length)) : lane.length
    const own = lane.slice(0, at).filter((each) => each.tag === card.tag).length
    record.session.dispatch(id, [{ ...given, cardId: card.raw, index: own }, ...args.slice(1)], extra)
    return true
  }

  const merged: MergedDoorSession = {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispatch(callback, args, extra) {
      if (closed) return
      const parsed = parseCallback(callback)
      if (!parsed) return
      if (refused !== null) {
        refused = null
        recompute()
      }
      if (parsed.scope !== DOOR_WIDE) {
        const record = byTag(parsed.scope)
        if (!record?.session) return
        // A press inside a server's item sends that server's overlays to the front.
        if (itemScoped.has(callback) && overlayServer !== record.tag) {
          const before = overlayServer === null ? lead() : byTag(overlayServer)
          overlayServer = record.tag
          if (before && before !== record) closeOverlays(before)
          recompute()
        }
        acted.add(record.tag)
        record.session.dispatch(parsed.id, args, extra)
        return
      }
      const wide = doorWide.get(callback)
      if (!wide || drawnFrom?.kind !== 'merged') return
      const board = boards.get(callback)
      if (wide.type === 'Board' && wide.prop === 'onMove' && board && move(board, args, extra)) return
      const first = lead()
      for (const record of present()) {
        const id = indexOf(record.state!)?.callbacks.get(`${wide.instance}#${wide.prop}`)
        if (!id) continue
        // Only the lead's copy carries the gesture, so that what a press opens opens once.
        record.session!.dispatch(id, args, { ...extra, gesture: record === first && extra?.gesture === true })
      }
    },
    savesSecrets: () => present().every((record) => record.session!.savesSecrets()),
    async saveSecret(callback, secret) {
      const failed = { ok: false, message: null } as const
      const parsed = closed ? null : parseCallback(callback)
      if (!parsed) return failed
      if (parsed.scope !== DOOR_WIDE) {
        const record = byTag(parsed.scope)
        if (!record?.session) return failed
        acted.add(record.tag)
        return record.session.saveSecret(parsed.id, secret)
      }
      // A field outside every joined item belongs to the whole door, so each machine keeps the value, as each
      // hears a press there.
      const wide = doorWide.get(callback)
      if (!wide || drawnFrom?.kind !== 'merged') return failed
      const saves = present().flatMap((record) => {
        const id = indexOf(record.state!)?.callbacks.get(`${wide.instance}#${wide.prop}`)
        return id ? [record.session!.saveSecret(id, secret)] : []
      })
      const saved = await Promise.all(saves)
      return saved.find((each) => !each.ok) ?? (saved.length > 0 ? { ok: true } : failed)
    },
    navigate<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]) {
      if (closed) return
      if (refused !== null) refused = null
      const all = present()
      if (navJoined === null || all.length < 2) {
        // One server's own list.
        const only = all[0]
        only?.session!.navigate(event, payload)
        return
      }
      const { doorWide: wideRowsShown } = navJoined
      if (event === 'nav.create') {
        const to = (focus !== null && byTag(focus)) || lead()
        if (!to?.session) return
        overlayServer = to.tag
        acted.add(to.tag)
        to.session.navigate(event, payload)
        recompute()
        return
      }
      const id = (payload as { id?: unknown }).id
      if (typeof id !== 'string') return
      const own = doorUntag(id)
      const record = own ? byTag(own.tag) : undefined
      if (own && record?.session && !wideRowsShown.has(id)) {
        if (event === 'nav.select') {
          focus = record.tag
          overlayServer = record.tag
          chosen = id
          rowSent.clear()
        }
        record.session.navigate(event, { ...payload, id: own.raw })
        recompute()
        return
      }
      if (!wideRowsShown.has(id)) return
      if (event === 'nav.select') {
        focus = null
        chosen = id
        rowSent.clear()
      }
      for (const each of all) each.session!.navigate(event, payload)
      recompute()
    },
    reopen(args) {
      for (const record of records) record.session?.reopen(args)
    },
    retry() {
      for (const record of records) record.session?.retry()
    },
    close() {
      if (closed) return
      closed = true
      for (const record of records) {
        record.stop?.()
        record.session?.close()
        record.session = null
      }
      listeners.clear()
    },
    setServers,
  }
  setServers(initial)
  return merged
}

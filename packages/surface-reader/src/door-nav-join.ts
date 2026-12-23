import {
  addDoorNavProgress,
  type ExtensionDoorNav,
  type ExtensionDoorNavItem,
} from '../../extension-sdk/src/door-nav.js'

// The sidebar of a door that the client joins from several servers
// (docs/decisions/0002-one-door-for-each-extension.md). A merged surface door
// (merge.ts) and a frame door whose worker sets its list (frame-door.ts) join
// their lists in the same way:
//
// - A row whose id the door declares as belonging to the whole door is shown
//   once, at the top, from the lead's list. Its progress is every machine's
//   together.
// - Every other row belongs to the machine that lists it, even when another
//   machine lists the same id. It is grouped under its machine's name, and its
//   id carries the server's tag, so that two servers' `b1` never meet.
//
// The tag is a short hash of the server's key. The layer that joins keeps the
// server for each tag, and a press on a row goes to that server with the row's
// own id.

/** A row of a joined list. A row of a server that is away is drawn dimmed, and it takes no press. */
export type JoinedDoorNavItem = ExtensionDoorNavItem & { away?: true }

/** A joined list: the door's own shape, with rows that may be away. */
export type JoinedDoorNav = Omit<ExtensionDoorNav, 'items'> & { items: JoinedDoorNavItem[] }

/** One server's list, as the joining layer hands it in. */
export type DoorNavSource = {
  /** The server's tag (`doorServerTag`). */
  tag: string
  /** The machine's name: the heading of its rows. */
  name: string
  nav: ExtensionDoorNav
  /** The server is away: its rows are drawn dimmed and take no press. */
  away?: boolean
}

/** A server's tag: a short hash of its key, in the characters that a BoardCard's id takes. */
export function doorServerTag(key: string, taken: ReadonlySet<string>): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  let tag = `m${hash.toString(36)}`
  for (let n = 2; taken.has(tag); n += 1) tag = `m${hash.toString(36)}${n}`
  return tag
}

/** A key or an id of a server's own, as a joined door carries it. */
export const doorTagged = (tag: string, raw: string): string => `${tag}:${raw}`

/** The tag and the server's own key or id of one that a joined door carries; null for one that carries none. */
export function doorUntag(value: string): { tag: string; raw: string } | null {
  const at = value.indexOf(':')
  if (at <= 1 || !/^m[0-9a-z]+$/u.test(value.slice(0, at))) return null
  return { tag: value.slice(0, at), raw: value.slice(at + 1) }
}

/**
 * Several servers' lists as one: the rows of the whole door that the lead
 * lists, then each machine's own rows under its name, in the order of
 * `sources`. `wideRows` names the ids that the door declares as belonging to
 * the whole door. Answers the rows, the ids of the door-wide rows that were
 * shown, and the lead's "New …" row. `selected` is left to the caller.
 */
export function joinDoorNavs(
  sources: readonly DoorNavSource[],
  lead: DoorNavSource,
  wideRows: ReadonlySet<string>,
  onMachine: (label: string, machine: string) => string,
): { items: JoinedDoorNavItem[]; doorWide: Set<string>; create?: { label: string } } {
  const doorWide = new Set<string>()
  for (const row of lead.nav.items) if (wideRows.has(row.id)) doorWide.add(row.id)
  const items: JoinedDoorNavItem[] = []
  for (const row of lead.nav.items) {
    if (!doorWide.has(row.id)) continue
    const theirs = sources.map(({ nav }) => nav.items.find((each) => each.id === row.id))
    const details = new Set(theirs.map((each) => each?.detail))
    const counts = theirs.flatMap((each) => (each?.progress ? [each.progress] : []))
    const { detail, progress: _progress, section: _section, ...rest } = row
    items.push({
      ...rest,
      ...(details.size === 1 && detail !== undefined ? { detail } : {}),
      ...(counts.length > 0 ? { progress: addDoorNavProgress(counts) } : {}),
    })
  }
  for (const { tag, name, nav, away } of sources)
    for (const row of nav.items) {
      if (doorWide.has(row.id)) continue
      items.push({
        ...row,
        id: doorTagged(tag, row.id),
        section: row.section === undefined ? name : onMachine(row.section, name),
        ...(away ? { away: true as const } : {}),
      })
    }
  return { items, doorWide, ...(lead.nav.create ? { create: lead.nav.create } : {}) }
}

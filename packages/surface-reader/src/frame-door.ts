import type {
  ExtensionDoorNav,
  ExtensionDoorNavEventName,
  ExtensionDoorNavEvents,
} from '../../extension-sdk/src/door-nav.js'
import { doorServerTag, doorTagged, doorUntag, joinDoorNavs, type JoinedDoorNav } from './door-nav-join.js'

// One frame door, joined from every server that the client reaches and that
// has the extension, for a door whose worker sets its sidebar list
// (`"sidebarFromWorker": true`, docs/decisions/0002-one-door-for-each-extension.md).
// The desktop window and the phone share it. It holds no connection and no
// words of its own: the client hands it each server's list as that server's
// worker set it (`extension.doorNav`), and draws the page of the server that
// it names.
//
// A client cannot merge two pages, so the door draws one server's page at a
// time. Its sidebar joins every server's list, with each machine's rows
// together under the machine's name, as a surface door without `merge` does
// (door-nav-join.ts). With one server, the list is that server's own.
//
// - The client owns the row that is chosen, as a server and that server's row
//   id. The page that is drawn is the chosen row's server's.
// - Choosing a row draws that server's page and tells it `nav.select`.
// - A page that says which row it shows (`studio.nav.set` with `selected`, or
//   `studio.nav.select`) is followed on its own server. That covers a row that
//   the page made, or that an agent showed. The rows themselves come from the
//   worker alone.
// - "New …" (the list's `create` row) goes to the lead server: the client's
//   own machine when it has the extension, otherwise the first server that
//   answered, as the merge layer picks the layout.
// - An item of a row's menu goes to the row's own server, through its page,
//   which is drawn and told the row first when another server's page was.
// - A server that the client no longer reaches keeps its last rows, dimmed and
//   without presses. Its page is not drawn while it is away.
// - A server that answered that it no longer has the door is let go with its
//   rows. The client names those apart (`setServers`), since a server that is
//   only left out may be reconnecting.

/** A server that has the door, as the client hands it in. */
export type JoinedFrameServer = {
  /** What names the server from one moment to the next: its route, or its environment id. */
  key: string
  /** The machine's name: the heading of its rows. */
  name: string
  /** The client's own machine, which leads whenever it has the door. */
  own?: boolean
}

export type JoinedFrameDoorState = {
  /** The joined list, with the chosen row selected. Null until a server has set a list. */
  nav: JoinedDoorNav | null
  /** The key of the server whose page is drawn; null while no server is here. */
  shown: string | null
}

/** One use of the list, for one server's page: what that page hears. */
export type JoinedFrameDelivery = {
  key: string
  event: ExtensionDoorNavEventName
  payload: ExtensionDoorNavEvents[ExtensionDoorNavEventName]
}

export type JoinedFrameDoor = {
  /**
   * The servers that have the door now, in the client's order. One that is
   * left out keeps its last rows, dimmed, unless `without` names it: the keys
   * of the servers that answered that they do not have the door.
   */
  setServers(servers: readonly JoinedFrameServer[], without?: readonly string[]): void
  /** A server's list as its worker set it, or null before it set one. */
  setList(key: string, nav: ExtensionDoorNav | null): void
  state(): JoinedFrameDoorState
  subscribe(listener: () => void): () => void
  /**
   * The person used the joined list. Answers what each server's page hears,
   * in order, with the row's own id. The page of the first one is drawn.
   * Nothing for a row of a server that is away.
   */
  use<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]): JoinedFrameDelivery[]
  /** A server's page said which row it shows, or null for none. */
  follow(key: string, selected: string | null): void
  /**
   * The row that is chosen on a server's page, in that server's own id, or
   * null when none is. A page of that server that is drawn again is told it
   * first, since the client owns the choice.
   */
  chosen(key: string): string | null
}

type Server = {
  key: string
  tag: string
  name: string
  own: boolean
  present: boolean
  nav: ExtensionDoorNav | null
  /** The order in which servers first set a list, for the lead. */
  answered: number
}

export function createJoinedFrameDoor(options: {
  /** A heading for a machine's own section of rows: "Boards on mac-mini". */
  onMachine(label: string, machine: string): string
}): JoinedFrameDoor {
  let servers: Server[] = []
  let answeredCount = 0
  /** The row that the person chose, or the page that "New …" drew: a server, and its row id or none. */
  let chosen: { key: string; id: string | null } | null = null
  /** Whether a server left with its rows, so that a list with no rows left is an empty one. */
  let emptied = false
  const listeners = new Set<() => void>()
  let state: JoinedFrameDoorState = { nav: null, shown: null }

  const byKey = (key: string): Server | undefined => servers.find((server) => server.key === key)

  /** The lead: the client's own machine while it is here, else the first here that set a list, else the first here. */
  function lead(): Server | null {
    const here = servers.filter((server) => server.present)
    const own = here.find((server) => server.own)
    if (own) return own
    const answered = here.filter((server) => server.nav !== null).sort((a, b) => a.answered - b.answered)
    return answered[0] ?? here[0] ?? null
  }

  /** The servers whose rows the list shows: those that set one, here or away. */
  const listed = (): Server[] => servers.filter((server) => server.nav !== null)

  /** The server that a row of the joined list belongs to, and its own id there. */
  function rowOf(id: string): { server: Server; raw: string } | null {
    const all = listed()
    if (all.length === 1) return { server: all[0]!, raw: id }
    const own = doorUntag(id)
    const server = own ? servers.find((each) => each.tag === own.tag) : undefined
    return server && own ? { server, raw: own.raw } : null
  }

  function compute(): void {
    const first = lead()
    const chosenServer = chosen ? byKey(chosen.key) : undefined
    const shown = chosenServer?.present ? chosenServer : first
    const all = listed()
    let nav: JoinedDoorNav | null = emptied ? { items: [], selected: null } : null
    if (all.length === 1) {
      const only = all[0]!
      const { selected: _selected, ...rest } = only.nav!
      nav = {
        ...rest,
        items: only.present ? rest.items : rest.items.map((item) => ({ ...item, away: true as const })),
        selected: chosen && chosen.key === only.key && only.present ? chosen.id : null,
      }
    } else if (all.length > 1) {
      const sources = all.map((server) => ({
        tag: server.tag,
        name: server.name,
        nav: server.nav!,
        ...(server.present ? {} : { away: true }),
      }))
      const leadSource = sources.find((source) => source.tag === first?.tag) ?? sources[0]!
      const joined = joinDoorNavs(sources, leadSource, new Set(), options.onMachine)
      nav = {
        items: joined.items,
        selected:
          chosen && chosenServer?.present && chosen.id !== null ? doorTagged(chosenServer.tag, chosen.id) : null,
        ...(joined.create ? { create: joined.create } : {}),
      }
    }
    const next: JoinedFrameDoorState = { nav, shown: shown?.key ?? null }
    if (JSON.stringify(next) === JSON.stringify(state)) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  return {
    setServers(given, without = []) {
      const taken = new Set<string>()
      const next: Server[] = []
      for (const server of given) {
        const held = byKey(server.key)
        const tag = held?.tag ?? doorServerTag(server.key, taken)
        taken.add(tag)
        next.push({
          key: server.key,
          tag,
          name: server.name,
          own: server.own === true,
          present: true,
          nav: held?.nav ?? null,
          answered: held?.answered ?? Number.MAX_SAFE_INTEGER,
        })
      }
      // A server that is not here any more keeps its last rows, dimmed. One that set none, or that no longer has
      // the door, is let go.
      for (const server of servers)
        if (!next.some((each) => each.key === server.key) && server.nav !== null && !taken.has(server.tag)) {
          if (without.includes(server.key)) {
            emptied = true
            continue
          }
          taken.add(server.tag)
          next.push({ ...server, present: false })
        }
      servers = next
      compute()
    },
    setList(key, nav) {
      const server = byKey(key)
      if (!server) return
      if (nav !== null && server.nav === null && server.answered === Number.MAX_SAFE_INTEGER)
        server.answered = answeredCount++
      server.nav = nav
      compute()
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    use(event, payload) {
      if (event === 'nav.create') {
        const to = lead()
        if (!to) return []
        chosen = { key: to.key, id: null }
        compute()
        return [{ key: to.key, event, payload }]
      }
      const id = (payload as { id?: unknown }).id
      if (typeof id !== 'string') return []
      const row = rowOf(id)
      if (!row?.server.present) return []
      const key = row.server.key
      if (event === 'nav.select') {
        chosen = { key, id: row.raw }
        compute()
        return [{ key, event, payload: { id: row.raw } }]
      }
      // A row's menu goes to its own server's page. When another server's page is drawn, the row's is drawn
      // instead, on that row.
      const deliveries: JoinedFrameDelivery[] = []
      if (state.shown !== key) {
        chosen = { key, id: row.raw }
        compute()
        deliveries.push({ key, event: 'nav.select', payload: { id: row.raw } })
      }
      deliveries.push({ key, event, payload: { ...(payload as ExtensionDoorNavEvents['nav.menu']), id: row.raw } })
      return deliveries
    },
    follow(key, selected) {
      const server = byKey(key)
      if (!server?.present) return
      chosen = { key, id: selected }
      compute()
    },
    chosen: (key) => (chosen && chosen.key === key ? chosen.id : null),
  }
}

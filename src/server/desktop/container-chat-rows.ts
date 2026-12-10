import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { STUDIO_CONVERSATIONS_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { StudioContainerChat } from '../../../packages/studio-protocol/src/environment-access'
import type { ConversationThread } from '../../../packages/studio-protocol/src/conversation'
import type { StudioWorkspace } from '../../../packages/studio-protocol/src/workspaces'
import type { ChatContainerEntry } from '../../shared/containers'

// The chats of this desktop's own chat containers, as the desktop lists them to
// its paired devices (`containerChats.list`, docs/design/container-chats.md).
// A chat in a container is held by the server in that container, which only
// this desktop reaches. So this desktop follows each one on the owner
// connection that it already has to it, while the container runs, and keeps
// the chat's own row: its workspace and its agents, as that server lists them.
// A stopped container cannot answer, so its row is the one from the last time
// it ran, kept in a file beside this server's other records so that it
// outlives a restart. Nothing else of the container is kept.
//
// This is the one record on a desktop that names a chat that another server
// holds (AGENTS.md): it is kept only for the chat containers that this desktop
// made, and goes with the container.

type KeptRow = {
  environmentId: string
  workspace: StudioWorkspace | null
  conversations: ConversationThread[]
  readAt: number
}

type Stored = { v: 1; rows: Record<string, KeptRow> }

export type ContainerChatRowsDeps = {
  /** This desktop's owner client of a machine's server, connected already. */
  owner(route: string): Promise<{ client: StudioClient }>
  /** Hear each time main says a machine's server connected. Returns the unsubscriber. */
  onConnected(listener: (route: string) => void): () => void
  /** Where the rows are kept. */
  storePath: string
  /** The list a device reads changed (`conversations.changed`). */
  onChanged(): void
  now?(): number
  log?(message: string): void
}

export type ContainerChatRows = {
  /** Main's list of this desktop's chat containers, whole. */
  setContainers(entries: readonly ChatContainerEntry[]): void
  /** The chats, for a grant that may read workspaces or not. */
  list(options: { workspaces: boolean }): StudioContainerChat[]
  /** Settles once the rows kept from before this server started are drawn, and every write so far is done. */
  settled(): Promise<void>
  /** This desktop's chat container whose server has this environment id; null for any other id. */
  containerOf(environmentId: string): ChatContainerEntry | null
  close(): void
}

/** How long a burst of changes in a container is folded into one read. */
const READ_SETTLE_MS = 300

const routeOf = (machine: string) => `ssh:${machine}`

async function readStore(path: string): Promise<Map<string, KeptRow>> {
  try {
    const stored = JSON.parse(await readFile(path, 'utf8')) as Partial<Stored>
    if (stored.v !== 1 || !stored.rows || typeof stored.rows !== 'object') return new Map()
    return new Map(
      Object.entries(stored.rows).filter(
        ([, row]) => row && typeof row.environmentId === 'string' && Array.isArray(row.conversations) && row.readAt > 0,
      ),
    )
  } catch {
    return new Map()
  }
}

export function createContainerChatRows(deps: ContainerChatRowsDeps): ContainerChatRows {
  const now = deps.now ?? Date.now
  const rows = new Map<string, KeptRow>()
  let containers: ChatContainerEntry[] = []
  // Main's list has come: a kept row of a container not on it is not taken back.
  let containersKnown = false
  // The routes main said connected, until their owner client closes.
  const connected = new Set<string>()
  // The containers followed now, by machine.
  const followed = new Map<string, { stop(): void }>()
  let closed = false

  // The rows kept from before this server started, drawn where none was read since.
  const loaded = readStore(deps.storePath).then((kept) => {
    let added = false
    for (const [machine, row] of kept)
      if (!rows.has(machine) && (!containersKnown || entryOf(machine))) {
        rows.set(machine, row)
        added = true
      }
    if (added && !closed) deps.onChanged()
  })

  // Writes go one after another, each of the rows as they stand then.
  let writing: Promise<void> = Promise.resolve()
  const persist = (): void => {
    writing = writing
      .then(() => loaded)
      .then(async () => {
        await mkdir(dirname(deps.storePath), { recursive: true })
        const staged = `${deps.storePath}.${process.pid}`
        await writeFile(staged, JSON.stringify({ v: 1, rows: Object.fromEntries(rows) } satisfies Stored), {
          mode: 0o600,
        })
        await rename(staged, deps.storePath)
      })
      .catch((error: unknown) => {
        deps.log?.(
          `The rows of the chat containers were not kept: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
  }

  const entryOf = (machine: string) => containers.find((entry) => entry.machine === machine) ?? null

  async function read(machine: string, client: StudioClient): Promise<void> {
    const entry = entryOf(machine)
    const environmentId = client.welcome?.environment?.id
    // Only a chat that has started, on the server main recorded for it.
    if (!entry?.workspaceId || !environmentId || environmentId !== entry.environmentId) return
    const [workspaces, conversations] = await Promise.all([
      client.rpc['workspaces.list']({}),
      client.supports(STUDIO_CONVERSATIONS_CAPABILITY)
        ? client.request('conversation.list', {})
        : Promise.resolve({ conversations: [] as ConversationThread[] }),
    ])
    if (closed || !entryOf(machine)) return
    const row: KeptRow = {
      environmentId,
      workspace: workspaces.workspaces.find((workspace) => workspace.id === entry.workspaceId) ?? null,
      conversations: conversations.conversations.filter((thread) => thread.workspaceId === entry.workspaceId),
      readAt: now(),
    }
    const before = rows.get(machine)
    rows.set(machine, row)
    const { readAt: _was, ...kept } = before ?? { readAt: 0 }
    const { readAt: _is, ...next } = row
    if (JSON.stringify(kept) === JSON.stringify(next)) return
    persist()
    deps.onChanged()
  }

  async function follow(machine: string): Promise<void> {
    if (closed || followed.has(machine)) return
    const entry = entryOf(machine)
    if (!entry || entry.stopped || !entry.workspaceId || !connected.has(routeOf(machine))) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let unsubscribe: (() => void) | null = null
    const stop = (): void => {
      stopped = true
      if (timer) clearTimeout(timer)
      unsubscribe?.()
      if (followed.get(machine) === handle) followed.delete(machine)
    }
    const handle = { stop }
    followed.set(machine, handle)
    let client: StudioClient
    try {
      client = (await deps.owner(routeOf(machine))).client
    } catch (error) {
      stop()
      deps.log?.(`The chat in ${machine} was not read: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (stopped) return
    const readNow = (): void =>
      void read(machine, client).catch((error: unknown) =>
        deps.log?.(`The chat in ${machine} was not read: ${error instanceof Error ? error.message : String(error)}`),
      )
    if (client.supports(STUDIO_CONVERSATIONS_CAPABILITY))
      unsubscribe = client.subscribe(
        'conversations.changed',
        {},
        {
          onPayload: () => {
            timer ??= setTimeout(() => {
              timer = null
              if (!stopped) readNow()
            }, READ_SETTLE_MS)
          },
        },
      )
    const ended = (): void => {
      connected.delete(routeOf(machine))
      stop()
    }
    client.closed.then(ended, ended)
    readNow()
  }

  const stopListening = deps.onConnected((route) => {
    connected.add(route)
    const machine = route.startsWith('ssh:') ? route.slice(4) : null
    // A new connection is a new client: what was followed on the old one is let go.
    if (machine) {
      followed.get(machine)?.stop()
      void follow(machine)
    }
  })

  return {
    setContainers(entries) {
      containers = [...entries]
      containersKnown = true
      const known = new Set(entries.map((entry) => entry.machine))
      let dropped = false
      for (const machine of [...rows.keys()])
        if (!known.has(machine)) {
          rows.delete(machine)
          dropped = true
        }
      for (const [machine, handle] of followed) if (!known.has(machine) || entryOf(machine)?.stopped) handle.stop()
      for (const entry of entries) void follow(entry.machine)
      if (dropped) {
        persist()
        deps.onChanged()
      }
    },
    list({ workspaces }) {
      return containers.flatMap((entry) => {
        const row = rows.get(entry.machine)
        if (!row || !entry.environmentId || row.environmentId !== entry.environmentId) return []
        return [
          {
            environmentId: row.environmentId,
            place: entry.place,
            stopped: entry.stopped,
            ...(workspaces && row.workspace ? { workspace: row.workspace } : {}),
            conversations: row.conversations,
            readAt: row.readAt,
          },
        ]
      })
    },
    settled: () => loaded.then(() => writing),
    containerOf(environmentId) {
      // Each id is what a container's own server said, and an agent there can drive that server: an id
      // that two containers share names neither, so a device is never carried to the wrong one.
      const named = containers.filter((entry) => entry.environmentId === environmentId)
      return named.length === 1 ? named[0]! : null
    },
    close() {
      closed = true
      stopListening()
      for (const handle of [...followed.values()]) handle.stop()
    },
  }
}

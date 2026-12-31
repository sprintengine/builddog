import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'
import { visualKey } from '../../../../../../shared/chat-quotes'
import type { ArtifactRead, ConversationTransport } from '../conversationTransport'
import { artifactContentKey, artifactPictureSrc } from './artifactKey'

// What each chat's agent saved under a name, as this window follows it: one
// subscription for a chat however many of its cards are drawn, over the
// chat's own transport, so a chat on any machine reads the same. What was said
// of a chat, and the versions that were read, which never change once they are
// saved, stay for the chats that were followed last, so one that is drawn again
// shows its artifacts at once.

/** How long a chat is followed after its last reader: a row that scrolls away and back asks nothing again. */
const LINGER_MS = 15_000
/** How long after a machine could not be asked it is asked again. */
const ASK_AGAIN_MS = 5_000
/** The most versions kept read of one chat. */
const MAX_READ = 12
/** How many chats that nobody follows any more keep what was read of them. */
const RESTING_KEPT = 8

type Followed = {
  artifacts: readonly StudioArtifact[] | null
  listeners: Set<() => void>
  reads: Map<string, Promise<ArtifactRead>>
  stop: (() => void) | null
  linger: ReturnType<typeof setTimeout> | null
  /** Asks a machine that was away once more. */
  again: ReturnType<typeof setTimeout> | null
}

// Under the window's way to the chat's machine, and not under the transport: a
// paired chat's is made again with each view of the chat, and a card, a tile and
// a link may each hold another one.
const byMachine = new WeakMap<object, Map<string, Followed>>()

const idOf = (key: ConversationKey) => JSON.stringify([key.workspaceId, key.agentId])

function followedOf(transport: ConversationTransport, key: ConversationKey): Followed {
  const under = transport.keptUnder ?? transport
  let chats = byMachine.get(under)
  if (!chats) byMachine.set(under, (chats = new Map()))
  const id = idOf(key)
  let followed = chats.get(id)
  if (!followed)
    chats.set(
      id,
      (followed = { artifacts: null, listeners: new Set(), reads: new Map(), stop: null, linger: null, again: null }),
    )
  return followed
}

function follow(transport: ConversationTransport, key: ConversationKey, listener: () => void): () => void {
  const followed = followedOf(transport, key)
  followed.listeners.add(listener)
  if (followed.linger) clearTimeout(followed.linger)
  followed.linger = null
  const say = (artifacts: readonly StudioArtifact[]) => {
    followed.artifacts = artifacts
    for (const each of [...followed.listeners]) each()
  }
  const start = () => {
    if (followed.again) clearTimeout(followed.again)
    followed.again = null
    followed.stop = transport.followArtifacts!(
      { key },
      {
        onArtifacts: say,
        onEnd: (away) => {
          // The next reader asks again. What was last said stays drawn.
          followed.stop = null
          // A machine that is away has not said that it keeps none, so it is asked again while anyone reads.
          if (away) followed.again = setTimeout(() => followed.listeners.size && start(), ASK_AGAIN_MS)
          else if (!followed.artifacts) say([])
        },
      },
    )
  }
  if (!followed.stop) start()
  return () => {
    followed.listeners.delete(listener)
    if (followed.listeners.size) return
    followed.linger = setTimeout(() => {
      followed.stop?.()
      followed.stop = null
      if (followed.again) clearTimeout(followed.again)
      followed.again = null
      followed.linger = null
      rest(transport, key, followed)
    }, LINGER_MS)
  }
}

/** Keeps a chat that nobody follows, as the newest of the few that are kept so. */
function rest(transport: ConversationTransport, key: ConversationKey, followed: Followed): void {
  const chats = byMachine.get(transport.keptUnder ?? transport)
  if (!chats) return
  chats.delete(idOf(key))
  chats.set(idOf(key), followed)
  const resting = [...chats].filter(([, each]) => each.stop === null && each.listeners.size === 0)
  for (const [id] of resting.slice(0, -RESTING_KEPT)) chats.delete(id)
}

const NOTHING = () => () => undefined
const none = () => null

/** What the chat's agent has saved, the newest change first; null until its server has said, or for no chat. */
export function useChatArtifacts(
  transport: ConversationTransport | null,
  key: ConversationKey | null,
): readonly StudioArtifact[] | null {
  const { workspaceId, agentId, workspaceRoot } = key ?? {}
  const source = useMemo(() => {
    if (!transport?.followArtifacts || !workspaceId || !agentId) return null
    const chat = { workspaceId, agentId, workspaceRoot: workspaceRoot ?? '' }
    return {
      subscribe: (listener: () => void) => follow(transport, chat, listener),
      read: () => followedOf(transport, chat).artifacts,
    }
  }, [transport, workspaceId, agentId, workspaceRoot])
  return useSyncExternalStore(source?.subscribe ?? NOTHING, source?.read ?? none, source?.read ?? none)
}

/** A chat whose artifacts are followed, and the way to its server. */
export type FollowedChat = { transport: ConversationTransport; key: ConversationKey }

type Saved = readonly (readonly StudioArtifact[] | null)[]

/** `useChatArtifacts` for several chats at once, in their order. Pass the same list until it changes. */
export function useArtifactsOfChats(chats: readonly FollowedChat[]): Saved {
  const source = useMemo(() => {
    const read = chats.map(
      ({ transport, key }) =>
        () =>
          transport.followArtifacts ? followedOf(transport, key).artifacts : null,
    )
    let last: Saved = []
    return {
      subscribe: (listener: () => void) => {
        const stops = chats.map(({ transport, key }) =>
          transport.followArtifacts ? follow(transport, key, listener) : () => undefined,
        )
        return () => stops.forEach((stop) => stop())
      },
      read: () => {
        const next = read.map((each) => each())
        if (next.length !== last.length || next.some((each, index) => each !== last[index])) last = next
        return last
      },
    }
  }, [chats])
  return useSyncExternalStore(source.subscribe, source.read, source.read)
}

function readVersion(
  transport: ConversationTransport,
  key: ConversationKey,
  artifactId: string,
  version: number,
): Promise<ArtifactRead> {
  const { reads } = followedOf(transport, key)
  const id = `${artifactId}@${version}`
  const known = reads.get(id)
  if (known) return known
  const read = transport.readArtifact!({ key, artifactId, version })
  reads.set(id, read)
  if (reads.size > MAX_READ) reads.delete(reads.keys().next().value!)
  // One that failed is asked for again by the next that wants it.
  void read.then((done) => {
    if (!done.ok && reads.get(id) === read) reads.delete(id)
  })
  return read
}

/** How long a chat's machine has to say what the chat has, for a comment whose picture is looked for. */
const FIND_MS = 5_000

/**
 * The picture that a comment is on, where it is a version of one of the chat's
 * artifacts: a comment that waited in the draft while the window was closed
 * says only the key. Null when no version has it.
 */
export async function findArtifactPicture(
  transport: ConversationTransport,
  key: ConversationKey,
  visual: string,
): Promise<string | null> {
  if (!transport.followArtifacts || !transport.readArtifact) return null
  const { artifacts } = followedOf(transport, key)
  const listed =
    artifacts ??
    (await new Promise<readonly StudioArtifact[] | null>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        stop()
        resolve(followedOf(transport, key).artifacts)
      }
      const timer = setTimeout(done, FIND_MS)
      // Told later, never while it is still being asked: `stop` is not there yet.
      const stop = follow(transport, key, () => queueMicrotask(done))
    }))
  for (const { id, format, versions } of listed ?? [])
    for (const { version } of format === 'picture' ? versions : []) {
      if (visualKey(artifactContentKey(id, version)) !== visual) continue
      const read = await readVersion(transport, key, id, version)
      return read.ok ? artifactPictureSrc(read.read) : null
    }
  return null
}

/** One version's content; null while it is read. `again` asks once more after a failure. */
export function useArtifactContent(
  transport: ConversationTransport,
  key: ConversationKey,
  artifactId: string,
  version: number,
): { read: ArtifactRead | null; again: () => void } {
  const { workspaceId, agentId, workspaceRoot } = key
  const wanted = `${workspaceId}\n${agentId}\n${artifactId}@${version}`
  const [held, setHeld] = useState<{ wanted: string; read: ArtifactRead } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    void readVersion(transport, { workspaceId, agentId, workspaceRoot }, artifactId, version).then((read) => {
      if (current) setHeld({ wanted, read })
    })
    return () => {
      current = false
    }
  }, [transport, workspaceId, agentId, workspaceRoot, artifactId, version, wanted, attempt])
  const again = useCallback(() => {
    setHeld(null)
    setAttempt((n) => n + 1)
  }, [])
  return { read: held?.wanted === wanted ? held.read : null, again }
}

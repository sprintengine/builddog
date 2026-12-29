import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'
import type { ArtifactRead, ConversationTransport } from '../conversationTransport'

// What each chat's agent saved under a name, as this window follows it: one
// subscription for a chat however many of its cards are drawn, over the
// chat's own transport, so a chat on any machine reads the same. A version
// never changes once it is saved, so what was read of one is kept while its
// chat is followed.

/** How long a chat is followed after its last reader: a row that scrolls away and back asks nothing again. */
const LINGER_MS = 15_000
/** How long after a machine could not be asked it is asked again. */
const ASK_AGAIN_MS = 5_000
/** The most versions kept read of one chat. */
const MAX_READ = 12

type Followed = {
  artifacts: readonly StudioArtifact[] | null
  listeners: Set<() => void>
  reads: Map<string, Promise<ArtifactRead>>
  stop: (() => void) | null
  linger: ReturnType<typeof setTimeout> | null
  /** Asks a machine that was away once more. */
  again: ReturnType<typeof setTimeout> | null
}

const byTransport = new WeakMap<ConversationTransport, Map<string, Followed>>()

function followedOf(transport: ConversationTransport, key: ConversationKey): Followed {
  let chats = byTransport.get(transport)
  if (!chats) byTransport.set(transport, (chats = new Map()))
  const id = JSON.stringify([key.workspaceId, key.agentId])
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
      if (followed.again) clearTimeout(followed.again)
      byTransport.get(transport)?.delete(JSON.stringify([key.workspaceId, key.agentId]))
    }, LINGER_MS)
  }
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

import { useEffect, useMemo, useSyncExternalStore } from 'react'

import type { StudioChatGlance } from '../../../../../../packages/studio-protocol/src/followed'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { ChatLink } from '../../../../../shared/deep-link'
import type { AgentCli } from '../../../../../shared/workspace'
import { onFollowedEnvironmentChats } from '../../../studio/environmentChats'
import { askEnvironment, chatSourcesAvailable } from '../../../studio/environmentStudio'
import { useLinkedChat } from '../../workspace/otherMachines/listedChatAgents'
import { environmentChatSourceViews } from '../../workspace/otherMachines/environmentChatsNow'
import type { EnvironmentChatSourceView } from '../../workspace/otherMachines/remoteSessionsModel'

// What a link to a chat knows of it before it is opened: the harness that its
// mark is of, and what its preview says (`conversation.glance`). A chat's own
// agents are in the list that this window follows. A sub-agent is in no list,
// so its machine is asked once for its mark. A preview asks again for as long
// as it is open, and nothing is followed while none is.

/** How often an open preview asks again. */
const LIVE_MS = 2_500
/** The most chats whose last answer is kept once nothing draws them. */
const MAX_KEPT = 200

export type ChatGlanceRead = {
  /** The newest answer; kept while a later ask fails, so a short drop changes nothing. */
  glance: StudioChatGlance | null
  /** Set once an ask was refused: the chat is not there any more, or its machine did not answer. */
  missing?: 'gone' | 'away'
}

const NOTHING_READ: ChatGlanceRead = { glance: null }
const reads = new Map<string, ChatGlanceRead>()
const asking = new Set<string>()
const listeners = new Set<() => void>()
/** How many links to each chat are drawn: what a drawn one reads is never let go, or it would be asked for again. */
const drawn = new Map<string, number>()

function draw(address: string): () => void {
  drawn.set(address, (drawn.get(address) ?? 0) + 1)
  return () => {
    const left = drawn.get(address)! - 1
    if (left > 0) drawn.set(address, left)
    else drawn.delete(address)
  }
}

const addressOf = (link: ChatLink) => JSON.stringify([link.environmentId, link.chatId, link.agentId])

function keep(address: string, read: ChatGlanceRead): void {
  reads.delete(address)
  reads.set(address, read)
  if (reads.size > MAX_KEPT) {
    const idle = [...reads.keys()].find((kept) => kept !== address && !drawn.has(kept))
    if (idle) reads.delete(idle)
  }
  for (const listener of [...listeners]) listener()
}

/**
 * The machine that has a link's chat, as this window follows it. A link from
 * before links named a machine is looked for by its chat's id.
 */
export function sourceOfLink(
  link: Pick<ChatLink, 'environmentId' | 'chatId'>,
): Pick<EnvironmentChatSourceView, 'route' | 'machineName' | 'live' | 'entry'> | null {
  if (!chatSourcesAvailable()) return null
  return (
    environmentChatSourceViews().find((source) =>
      link.environmentId !== null
        ? source.environmentId === link.environmentId
        : source.entry.conversations?.some((conversation) => conversation.workspaceId === link.chatId),
    ) ?? null
  )
}

async function ask(link: ChatLink): Promise<void> {
  const address = addressOf(link)
  if (asking.has(address)) return
  const before = reads.get(address) ?? NOTHING_READ
  const source = sourceOfLink(link)
  // A chat's container that rests is not started for a look at it.
  if (!source?.live) return keep(address, { ...before, missing: 'away' })
  asking.add(address)
  const { chatId: workspaceId, agentId } = link
  const answer = await askEnvironment(
    { route: source.route, name: source.machineName },
    null,
    () => ({ code: 'outdated', message: '' }),
    (client) => client.request('conversation.glance', { workspaceId, ...(agentId ? { agentId } : {}) }),
    { onlyWhenConnected: true },
  )
  asking.delete(address)
  if (answer.ok) keep(address, { glance: answer.value })
  else keep(address, answer.code === 'not_found' ? { glance: null, missing: 'gone' } : { ...before, missing: 'away' })
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** What a link's chat is doing now, asked for again while the caller is drawn. */
export function useLiveChatGlance(link: ChatLink): ChatGlanceRead {
  const address = addressOf(link)
  useEffect(() => {
    const [environmentId, chatId, agentId] = JSON.parse(address) as [string | null, string, string | null]
    const read = () => void ask({ kind: 'chat', environmentId, chatId, agentId })
    read()
    const timer = setInterval(read, LIVE_MS)
    return () => clearInterval(timer)
  }, [address])
  const read = () => reads.get(address) ?? NOTHING_READ
  return useSyncExternalStore(subscribe, read, read)
}

/** The provider that a machine's list says a link's agent runs on, or for a link to a chat its first agent. */
function listedProvider(link: ChatLink): string | null {
  const listed = sourceOfLink(link)?.entry.conversations ?? []
  const found = listed.find(
    (conversation) =>
      conversation.workspaceId === link.chatId && (!link.agentId || conversation.agentId === link.agentId),
  )
  return found?.providerId ?? null
}

const subscribeWithLists = (listener: () => void) => {
  const stops: (() => void)[] = [subscribe(listener)]
  if (chatSourcesAvailable()) stops.push(onFollowedEnvironmentChats(listener))
  return () => {
    for (const stop of stops) stop()
  }
}

/** The harness of the agent that a link names, whose logo its mark is; null until it is known. */
export function useLinkedHarness(link: ChatLink): AgentCli | null {
  const address = addressOf(link)
  const stable = useMemo((): ChatLink => {
    const [environmentId, chatId, agentId] = JSON.parse(address) as [string | null, string, string | null]
    return { kind: 'chat', environmentId, chatId, agentId }
  }, [address])
  const provider = useSyncExternalStore(
    subscribeWithLists,
    () => listedProvider(stable) ?? reads.get(address)?.glance?.providerId ?? null,
  )
  // Asked once a machine that has it is reached, which can be after the message is drawn, and again when it is back.
  const askable = useSyncExternalStore(subscribeWithLists, () => {
    const read = reads.get(address)
    return provider === null && !read?.glance && read?.missing !== 'gone' && sourceOfLink(stable)?.live === true
  })
  useEffect(() => draw(address), [address])
  useEffect(() => {
    if (askable) void ask(stable)
  }, [askable, stable])
  return cliForConversationProvider(provider) as AgentCli | null
}

/** What a link's agent is called, as its machine last said; null for one that it has not been asked about. */
export function keptGlanceTitle(link: ChatLink): string | null {
  return reads.get(addressOf(link))?.glance?.title ?? null
}

/**
 * The name of what a link opens: the sub-agent's own, which its machine says,
 * or the title of the chat, from the lists that this window follows.
 */
export function useLinkedTitle(link: ChatLink): string | null {
  const chat = useLinkedChat(link)
  const own = useSyncExternalStore(subscribe, () => keptGlanceTitle(link))
  return link.under ? own : (chat?.title ?? null)
}

/** For tests: forget what was read. */
export function resetChatGlances(): void {
  reads.clear()
  asking.clear()
}

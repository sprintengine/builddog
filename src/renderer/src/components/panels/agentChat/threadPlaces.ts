import { useEffect, useMemo, useSyncExternalStore } from 'react'

import type {
  ConversationSubagent,
  ConversationSubagentPlace,
} from '../../../../../../packages/conversation-protocol/src/public'
import { watchEnvironments } from '../../../hooks/useEnvironments'
import {
  environmentChatSourceFor,
  environmentResting,
  keepEnvironmentAwake,
  onFollowedEnvironmentChats,
  type EnvironmentChatSource,
} from '../../../studio/environmentChats'
import { pairedConnectionOf, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { chatOfLink } from './artifacts/openArtifact'
import type { ConversationTransport } from './conversationTransport'
import type { ListedChatInput } from './listedChat'
import { createPairedChatTransport, pairedCommandsKey } from './pairedChat'

// A project's thread can run on another machine than the project
// (`ConversationSubagent.elsewhere`). It is an ordinary chat there, so this
// window reads and drives it by its address, over its own way to that machine,
// as it does any chat of that machine. The project's server says only where the
// thread is and what it last heard of it.
//
// The machine can be this computer, for a project that another one keeps. Its
// chat is then read over the window's own Studio, by the `local` route, and
// everything below is the same.

/** A chat as `useListedChat` reads one: by its address, with no record here. */
export type PlacedChat = ListedChatInput['chat']

const watchPlaces = (listener: () => void): (() => void) => {
  const stops = [onFollowedEnvironmentChats(listener), watchEnvironments(listener)]
  return () => stops.forEach((stop) => stop())
}

/** Where this window reaches a thread's chat; null for one not made yet, and for a machine that it does not reach. */
export function chatOfPlace(place: ConversationSubagentPlace): PlacedChat | null {
  if (!place.chatId) return null
  const chat = chatOfLink(place)
  if (!chat) return null
  return {
    environment: chat.environment ?? { route: WINDOW_STUDIO_ROUTE, name: place.machine },
    chatId: place.chatId,
    listed: {},
  }
}

/** `chatOfPlace`, followed: a machine can be paired, answer, or be removed while its thread is drawn. */
export function useChatOfPlace(place: ConversationSubagentPlace | undefined): PlacedChat | null {
  const read = (): string => {
    const chat = place ? chatOfPlace(place) : null
    return chat ? JSON.stringify([chat.environment.route, chat.environment.name, chat.chatId]) : ''
  }
  const key = useSyncExternalStore(watchPlaces, read, read)
  return useMemo(() => {
    if (!key) return null
    const [route, name, chatId] = JSON.parse(key) as [string, string, string]
    return { environment: { route, name }, chatId, listed: {} }
  }, [key])
}

/** Follow the machine of a chat drawn beside a project's, for as long as it is drawn (`keepEnvironmentAwake`). */
export function useKeepPlaceAwake(chat: PlacedChat | null): void {
  const route = chat?.environment.route ?? null
  useEffect(() => (route ? keepEnvironmentAwake(route) : undefined), [route])
}

/** Which of these threads this window reaches, as one string that moves when one of them does. */
export function useReachedThreads(threads: readonly ConversationSubagent[]): string {
  const read = (): string =>
    threads
      .flatMap(({ agentId, elsewhere }) => {
        const chat = elsewhere ? chatOfPlace(elsewhere) : null
        return chat ? `${agentId} ${chat.environment.route} ${environmentResting(chat.environment.route)}` : []
      })
      .join('\n')
  return useSyncExternalStore(watchPlaces, read, read)
}

/** What names the chat of a thread among this window's sessions, as its own view names it (`useListedChat`). */
export function placedRoot({ environment, chatId }: PlacedChat, agentId: string): string {
  return pairedCommandsKey(environment.route, { workspaceId: chatId, agentId })
}

const transports = new Map<string, { source: EnvironmentChatSource; transport: ConversationTransport }>()

/**
 * The transport that a thread is read through while its own view is not drawn:
 * its question in the project's chat, what it made, a Stop from the card. One
 * for each thread, and made again when the window's way to the machine is.
 */
export function placedTransport({ environment, chatId }: PlacedChat, agentId: string): ConversationTransport {
  const { route, name } = environment
  const key = placedRoot({ environment, chatId, listed: {} }, agentId)
  const source = environmentChatSourceFor(environment)
  const known = transports.get(key)
  if (known?.source === source) return known.transport
  const transport = createPairedChatTransport({
    key: { connectionId: pairedConnectionOf(route) ?? route, workspaceId: chatId, agentId }, // chat-locality-allow: a paired chat's key names its pairing
    target: environment,
    machineName: name,
  })
  transports.set(key, { source, transport })
  return transport
}

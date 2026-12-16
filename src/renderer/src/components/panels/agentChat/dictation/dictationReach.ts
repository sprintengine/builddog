import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type { StudioSpeechStatus } from '../../../../../../../packages/studio-protocol/src/speech'
import { STUDIO_SPEECH_CAPABILITY } from '../../../../../../../packages/studio-protocol/src/public'
import { windowStudioIsAnotherMachine } from '../../../../studio/windowStudioClient'
import { publishDiagnosticSync } from '../../../../utils/diagnostics'
import { copy } from '../../../../../../shared/copy'
import type { ChatServices, ChatSpeechSource } from '../chatServices'
import { localConversationTransport, type ConversationTransport } from '../conversationTransport'

// Which BuildDog turns a chat's recordings into text, and so whether the
// composer shows a microphone at all.
//
// The chat's own BuildDog, first: the one that holds the chat, whichever
// machine that is, reached over the chat's own transport as everything else
// the chat does is. Its speech providers, its dictionary and its polish are the
// ones that the chat's other clients (the phone, another desktop, a browser
// tab) use too, so a chat dictates the same from everywhere.
//
// When that BuildDog has no provider (none installed there, or it hosts no
// extensions), the window's own BuildDog is used instead, as long as it runs
// on the computer that the window is on: a desktop window's always does. The
// recording then goes no further than the computer that recorded it, and only
// the text goes on to the chat. A browser tab's BuildDog is on another machine,
// one that the chat need not be on, so a browser tab never sends a recording
// there in place of the chat's: the person would not know that a third machine
// heard them.
//
// The microphone shows only while one of the two lists at least one provider,
// and comes and goes as providers are installed, switched on or off, or
// chosen (`speech.changed`), without a reload.
//
// New chat has no chat yet. Its BuildDog is the one where the chat will be
// created, as New chat has it picked at the moment (`newChatDictationTarget`),
// and the rule above holds as it is: that BuildDog first, then a desktop
// window's own, and never a browser tab's own in place of another machine's.
// The pick is followed as it changes, so a recording made with one machine
// picked is turned into text on the one picked when it stops.

/** Why a recording cannot be made in this page, or null when it can. */
export function dictationUnsupportedReason(scope: typeof globalThis = globalThis): string | null {
  // not-copy: a reason written to the diagnostics log for developers.
  if (scope.isSecureContext === false) return 'the page is not a secure context (it is not on loopback or HTTPS)'
  // not-copy: a reason written to the diagnostics log for developers.
  if (typeof scope.navigator?.mediaDevices?.getUserMedia !== 'function') return 'the page has no getUserMedia'
  // not-copy: a reason written to the diagnostics log for developers.
  if (typeof scope.AudioWorkletNode !== 'function') return 'the page has no AudioWorklet'
  return null
}

/**
 * The BuildDog where a chat started from New chat will be created, which is
 * the one that its dictation asks first; null for the window's own. It is
 * where New chat starts the chat:
 * - a fresh container is made by the window's own BuildDog, which the request
 *   to start the chat goes to, since the container is not there yet;
 * - another machine picked (a paired desktop, an SSH machine, a container that
 *   is running) is that machine's;
 * - a chat agent in a WSL distribution on this computer is the distribution's;
 * - anything else is the window's own, which a terminal agent's record is
 *   kept by, wherever its terminal runs.
 */
export function newChatDictationTarget<T>(input: {
  freshContainer: boolean
  /** Another machine picked, or null. */
  machine: T | null
  /** The WSL distribution that a chat agent starts in, or null. */
  distribution: T | null
}): T | null {
  if (input.freshContainer) return null
  return input.machine ?? input.distribution
}

/** Which BuildDog transcribes, or null where none can (and no microphone shows). */
export type DictationServer = 'chat' | 'window' | null

type ServerReach = {
  /** It serves dictation and this client may dictate into its chats (`capabilities.dictation`). */
  offered: boolean
  /** What its `speech.status` answered; null before it answers. */
  status: StudioSpeechStatus | null
}

/** The rule above, on what each BuildDog said and whether this page can record. */
export function dictationServer(input: {
  /** Why this page cannot record, or null when it can (`dictationUnsupportedReason`). */
  unsupported: string | null
  /** This client may drive the chat: a chat that it only reads takes no dictation from anywhere. */
  drivable: boolean
  chat: ServerReach
  /** The window's own BuildDog, and whether it is on another machine than the window. */
  window: (ServerReach & { anotherMachine: boolean }) | null
}): DictationServer {
  if (input.unsupported !== null || !input.drivable) return null
  const hasProvider = (reach: ServerReach) => reach.offered && (reach.status?.providers.length ?? 0) > 0
  if (hasProvider(input.chat)) return 'chat'
  if (input.window && !input.window.anotherMachine && hasProvider(input.window)) return 'window'
  return null
}

// ── Each BuildDog's status, shared by every composer that reads it ─────────

type StatusStore = {
  read(): StudioSpeechStatus | null
  subscribe(listener: () => void): () => void
  /** Ask for the status again. */
  refresh(): void
}

const stores = new WeakMap<ChatSpeechSource, StatusStore>()

/** One BuildDog's status: asked for when the first composer reads it, then followed by its pushes. */
function storeOf(speech: ChatSpeechSource, services: ChatServices): StatusStore {
  const known = stores.get(speech)
  if (known) return known
  let status: StudioSpeechStatus | null = null
  let stopFollowing: (() => void) | null = null
  const listeners = new Set<() => void>()
  const set = (next: StudioSpeechStatus) => {
    status = next
    for (const listener of [...listeners]) listener()
  }
  const refresh = () => {
    void speech.status().then(set, () => undefined)
  }
  const store: StatusStore = {
    read: () => status,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        refresh()
        stopFollowing =
          services.followPush?.({
            topic: 'speech.changed',
            params: {},
            capability: STUDIO_SPEECH_CAPABILITY,
            onPayload: set,
          }) ?? null
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return
        stopFollowing?.()
        stopFollowing = null
      }
    },
    refresh,
  }
  stores.set(speech, store)
  return store
}

const NO_STATUS = () => null
const NO_SUBSCRIPTION = () => () => undefined

/**
 * What one BuildDog's `speech.status` says, followed while the caller reads
 * it; null before it answers, or for no BuildDog. Read again when `key`
 * changes (a reconnect hands the chat a new welcome, and the pushes of the
 * run before are gone).
 */
function useSpeechStatus(services: ChatServices | null, key: unknown): StudioSpeechStatus | null {
  const speech = services?.speech ?? null
  const store = speech && services ? storeOf(speech, services) : null
  const status = useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIPTION, store?.read ?? NO_STATUS)
  // The first read is the subscription's own; a later key is a reconnect.
  const firstKey = useRef(key)
  useEffect(() => {
    if (key !== firstKey.current) store?.refresh()
  }, [store, key])
  return status
}

// A page that cannot record says why once, in the log: a browser tab on
// plain HTTP is the usual reason, and a person who wonders where the
// microphone went finds it there.
let unsupportedSaid = false
function sayUnsupported(reason: string): void {
  if (unsupportedSaid) return
  unsupportedSaid = true
  publishDiagnosticSync({
    level: 'info',
    source: 'workspace',
    title: copy.panels.agentChat.dictation.noMicrophoneHere,
    message: copy.panels.agentChat.dictation.thisPageCannotRecord(reason),
  })
}

/**
 * The speech source that a chat's composer dictates through, and what it
 * says, or null where the composer shows no microphone. `unsupported` is why
 * this page cannot record (`dictationUnsupportedReason`), or null.
 */
export function useDictationReach(
  transport: ConversationTransport,
  unsupported: string | null,
): { source: ChatSpeechSource; status: StudioSpeechStatus } | null {
  const { capabilities, services } = transport
  const chatOffered = capabilities.dictation && services.speech !== undefined
  const chatStatus = useSpeechStatus(unsupported === null && chatOffered ? services : null, capabilities)
  const chatHas = chatOffered && (chatStatus?.providers.length ?? 0) > 0
  // The window's own BuildDog is asked only where the chat's has no provider.
  const own = localConversationTransport
  const anotherMachine = windowStudioIsAnotherMachine()
  const ownOffered = own !== transport && own.capabilities.dictation && own.services.speech !== undefined
  const asksOwn = unsupported === null && capabilities.operate && !chatHas && ownOffered && !anotherMachine
  const ownStatus = useSpeechStatus(asksOwn ? own.services : null, own.capabilities)
  useEffect(() => {
    if (unsupported !== null && chatOffered) sayUnsupported(unsupported)
  }, [unsupported, chatOffered])
  const server = dictationServer({
    unsupported,
    drivable: capabilities.operate,
    chat: { offered: chatOffered, status: chatStatus },
    window: { offered: ownOffered, status: ownStatus, anotherMachine },
  })
  return useMemo(() => {
    if (server === 'chat' && services.speech && chatStatus) return { source: services.speech, status: chatStatus }
    if (server === 'window' && own.services.speech && ownStatus)
      return { source: own.services.speech, status: ownStatus }
    return null
  }, [server, services.speech, chatStatus, own.services.speech, ownStatus])
}

/**
 * What the window's own BuildDog says about dictation, for Settings ›
 * Dictation: `served` is false where it does not turn speech into text, and
 * `status` is null until it answers.
 */
export function useWindowSpeechStatus(): { served: boolean; status: StudioSpeechStatus | null } {
  const own = localConversationTransport
  const served = own.capabilities.dictation && own.services.speech !== undefined
  const status = useSpeechStatus(served ? own.services : null, own.capabilities)
  return { served, status }
}

import { useSyncExternalStore } from 'react'

import type {
  MeshChangeConversationResult,
  MeshConversationChange,
  MeshSettleConversationResult,
} from '../../../shared/tailnet-mesh'
import {
  drawnBeforeListed,
  type PendingNewChat,
  type RemoteChatPending,
  type RemoteConversation,
  type StartingChatMessage,
} from '../components/workspace/otherMachines/remoteSessionsModel'
import { changeEnvironmentChat, settleEnvironmentChat, type ChatRestAsked } from './environmentChatRecords'
import { followedEnvironmentChats, onFollowedEnvironmentChats, type EnvironmentRows } from './environmentChats'
import type { EnvironmentTarget } from './environmentStudio'

// A change asked of a chat's Studio, drawn on its row at once.
//
// A chat's row is its environment's list (`environmentChats.ts`), on this
// computer as on any other machine, and that list says a change only once it
// has been read again after the Studio took it. Meanwhile the row wears what
// was asked, so a Settle, a Star or a Snooze does not flick back for a moment.
// It is held here, by the chat (its route and its id there), for every caller
// of every kind of chat: the store's own gestures on this computer's chats and
// the sidebar's on another machine's. It goes when a list asked after the
// Studio took the change comes back, which then says it (or what anyone did
// since), or at once when the Studio refuses it, which puts the row back as
// its list has it.

/** A change asked of a chat and not yet read back off its environment's list. */
export type PendingChatChange = {
  route: string
  chatId: string
  /** What the row wears meanwhile: every change asked of the chat since its list last said them. */
  facts: RemoteChatPending
  /** When the Studio took the newest of them; null while it has not answered. */
  takenAt: number | null
}

/**
 * A message sent to a chat and not yet read back off its environment's list.
 *
 * The row's place is the list's clock of when the person last wrote to the
 * chat. Its machine stamps that clock when the chat takes the message, which
 * is after it has started the chat's agent, and the list says it only once it
 * has been read again. Meanwhile the row sits where the message puts it. It
 * goes when the list says a message as late as this one, or one later than
 * the list said when this one was sent: the two machines' clocks may differ
 * by a little, and the message landing there moves the clock either way.
 */
export type PendingUserMessage = {
  route: string
  chatId: string
  /** When it was sent, by this computer's clock. */
  at: number
  /** When the list said that the person last wrote to the chat, as it was when this was sent. */
  listedBefore: number | null
}

const held = new Map<string, PendingChatChange>()
const sent = new Map<string, PendingUserMessage>()
const made = new Map<string, PendingNewChat>()
// Which ask holds each chat's entry: an answer to an older one is not the
// newest change's, and leaves the entry alone.
const holders = new Map<string, number>()
let asks = 0
let drawn: ReadonlyMap<string, PendingChatChange> = new Map()
let drawnSent: ReadonlyMap<string, PendingUserMessage> = new Map()
let drawnMade: readonly PendingNewChat[] = []
const listeners = new Set<() => void>()
let unfollow: (() => void) | null = null

/** A chat's key here: its route and its id there. */
export function pendingChatKey(route: string, chatId: string): string {
  return `${route}\u0000${chatId}`
}

function publish(): void {
  drawn = new Map(held)
  drawnSent = new Map(sent)
  drawnMade = [...made.values()]
  for (const listener of listeners) listener()
  const holding = held.size + sent.size + made.size > 0
  if (holding && !unfollow) unfollow = onFollowedEnvironmentChats(releaseRead)
  else if (!holding && unfollow) {
    unfollow()
    unfollow = null
  }
}

/**
 * Whether a list asked once the Studio had taken the change has come back, so
 * the list says it now. The Studio wrote the change before it answered, so a
 * list asked from the moment the answer came (the same millisecond included)
 * was read after the write.
 */
export function pendingChatChangeRead(change: PendingChatChange, listAskedAt: number | null | undefined): boolean {
  return change.takenAt !== null && typeof listAskedAt === 'number' && listAskedAt >= change.takenAt
}

/** When an environment's lists say that the person last wrote to one of its chats; null when they say nothing. */
function listedUserMessageAt(rows: EnvironmentRows, chatId: string): number | null {
  let latest = rows.browse?.workspaces.find((workspace) => workspace.id === chatId)?.row?.lastUserMessageAt ?? null
  for (const conversation of rows.conversations ?? [])
    if (conversation.workspaceId === chatId && typeof conversation.lastUserMessageAt === 'number')
      latest = Math.max(latest ?? 0, conversation.lastUserMessageAt)
  return latest
}

/** Whether the list says the message now (`PendingUserMessage`). */
function userMessageRead(message: PendingUserMessage, listed: number | null): boolean {
  return listed !== null && (listed >= message.at || listed > (message.listedBefore ?? 0))
}

/** Let go of each change and message its environment's list says now, and of those on an environment no longer followed. */
function releaseRead(): void {
  const rowsOf = new Map(followedEnvironmentChats().map((source) => [source.route, source.snapshot().rows]))
  let released = false
  for (const [key, change] of held) {
    const rows = rowsOf.get(change.route)
    if (rows && !pendingChatChangeRead(change, rows.listAskedAt)) continue
    held.delete(key)
    holders.delete(key)
    released = true
  }
  for (const [key, message] of sent) {
    const rows = rowsOf.get(message.route)
    if (rows && !userMessageRead(message, listedUserMessageAt(rows, message.chatId))) continue
    sent.delete(key)
    released = true
  }
  for (const [key, chat] of made) {
    // A chat still starting goes only when its machine answers (`startedEnvironmentChat`).
    if (chat.starting) continue
    const rows = rowsOf.get(chat.route)
    if (rows && !newChatListed(rows, chat)) continue
    made.delete(key)
    released = true
  }
  if (released) publish()
}

/**
 * Whether a chat made from here is its list's now: the list names it, or a
 * browse asked a little after it was made has answered without it
 * (`drawnBeforeListed`), which then means it is not there to draw.
 */
function newChatListed(rows: EnvironmentRows, chat: PendingNewChat): boolean {
  if (rows.browse?.workspaces.some((workspace) => workspace.id === chat.chatId)) return true
  if (rows.conversations?.some((conversation) => conversation.workspaceId === chat.chatId)) return true
  return typeof rows.browseAskedAt === 'number' && !drawnBeforeListed(chat.createdAt, rows.browseAskedAt)
}

/**
 * This window made a chat on another machine: it has a row at once, drawn as
 * its creation answered, until that machine's list names it.
 */
export function recordNewEnvironmentChat(chat: PendingNewChat): void {
  made.set(pendingChatKey(chat.route, chat.chatId), chat)
  publish()
}

/**
 * A chat starts on another machine from here: its row is drawn at once, under
 * the create's command id, before that machine has answered. It stays until
 * `startedEnvironmentChat` puts the chat in its place or takes it away.
 */
export function recordStartingEnvironmentChat(chat: PendingNewChat & { starting: StartingChatMessage }): void {
  made.set(pendingChatKey(chat.route, chat.chatId), chat)
  publish()
}

/**
 * The machine answered a chat that `recordStartingEnvironmentChat` drew: the
 * starting row gives way to the chat, in the same place, in one change, so the
 * list never shows the two together or neither. With no chat (a refusal) the
 * row goes.
 */
export function startedEnvironmentChat(route: string, commandId: string, chat: PendingNewChat | null): void {
  made.delete(pendingChatKey(route, commandId))
  if (chat) made.set(pendingChatKey(chat.route, chat.chatId), chat)
  publish()
}

/** A chat still starting from here, by the route and command id its row is drawn under; null when there is none. */
export function startingEnvironmentChat(
  route: string,
  commandId: string,
): (PendingNewChat & { starting: StartingChatMessage }) | null {
  const chat = made.get(pendingChatKey(route, commandId))
  return chat?.starting ? { ...chat, starting: chat.starting } : null
}

/**
 * A person sent a chat a message from here: its row moves up at once, as a
 * chat this window keeps a record of does, until its list says so.
 */
export function recordChatUserMessage(route: string, chatId: string, at: number): void {
  const key = pendingChatKey(route, chatId)
  if ((sent.get(key)?.at ?? 0) >= at) return
  const rows = followedEnvironmentChats()
    .find((source) => source.route === route)
    ?.snapshot().rows
  const listedBefore = rows ? listedUserMessageAt(rows, chatId) : null
  if (listedBefore !== null && listedBefore >= at) return
  sent.set(key, { route, chatId, at, listedBefore: sent.get(key)?.listedBefore ?? listedBefore })
  publish()
}

/**
 * Ask a change of a chat's Studio, its row wearing `facts` until its list
 * says them. `ask` is the call; its answer is handed back as it came.
 */
async function askHeld<T extends { ok: boolean }>(
  target: EnvironmentTarget,
  chatId: string,
  facts: RemoteChatPending | undefined,
  ask: () => Promise<T>,
): Promise<T> {
  if (!facts) return ask()
  const key = pendingChatKey(target.route, chatId)
  const mine = ++asks
  holders.set(key, mine)
  held.set(key, { route: target.route, chatId, facts: { ...held.get(key)?.facts, ...facts }, takenAt: null })
  publish()
  const answered = (taken: boolean) => {
    const change = held.get(key)
    if (!change || holders.get(key) !== mine) return
    if (taken) held.set(key, { ...change, takenAt: Date.now() })
    else {
      held.delete(key)
      holders.delete(key)
    }
    publish()
    // Read again, so the list that says the change is what replaces it.
    if (taken)
      followedEnvironmentChats()
        .find((source) => source.route === target.route)
        ?.refresh()
  }
  try {
    const answer = await ask()
    answered(answer.ok)
    return answer
  } catch (error) {
    answered(false)
    throw error
  }
}

/** What was asked of a chat: its rest (Settle or Un-settle), or a change by its kind. */
export type ChatAsk = 'rest' | MeshConversationChange['kind']

const askListeners = new Set<(chat: string, ask: ChatAsk) => void>()

/**
 * Hear every change asked of any chat from this window, by the chat's key
 * (`pendingChatKey`), as it is asked. Every gesture on every kind of chat
 * comes through here, so this is where a newer change to a chat is told
 * apart from an older one (`chatUndo.ts`). Returns the unsubscribe.
 */
export function onChatAsked(listener: (chat: string, ask: ChatAsk) => void): () => void {
  askListeners.add(listener)
  return () => askListeners.delete(listener)
}

function told(target: EnvironmentTarget, chatId: string, ask: ChatAsk): void {
  const key = pendingChatKey(target.route, chatId)
  for (const listener of askListeners) listener(key, ask)
}

/** A row menu or management change to a chat (`changeEnvironmentChat`), its row wearing `facts` until its list says them. */
export function askChatChange(
  target: EnvironmentTarget,
  chatId: string,
  change: MeshConversationChange,
  facts?: RemoteChatPending,
): Promise<MeshChangeConversationResult> {
  told(target, chatId, change.kind)
  return askHeld(target, chatId, facts, () => changeEnvironmentChat(target, chatId, change))
}

/** Settle a chat, or bring it back (`settleEnvironmentChat`), its row wearing `facts` until its list says them. */
export function askChatRest(
  target: EnvironmentTarget,
  chatId: string,
  settled: boolean,
  asked: ChatRestAsked | undefined,
  facts?: RemoteChatPending,
): Promise<MeshSettleConversationResult> {
  told(target, chatId, 'rest')
  return askHeld(target, chatId, facts, () => settleEnvironmentChat(target, chatId, settled, asked))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The changes asked and not yet read back, by `pendingChatKey`. */
export function pendingChatChanges(): ReadonlyMap<string, PendingChatChange> {
  return drawn
}

/** `pendingChatChanges`, kept current. */
export function usePendingChatChanges(): ReadonlyMap<string, PendingChatChange> {
  return useSyncExternalStore(subscribe, pendingChatChanges)
}

/** The messages sent and not yet read back, by `pendingChatKey`. */
export function pendingUserMessages(): ReadonlyMap<string, PendingUserMessage> {
  return drawnSent
}

/** `pendingUserMessages`, kept current. */
export function usePendingUserMessages(): ReadonlyMap<string, PendingUserMessage> {
  return useSyncExternalStore(subscribe, pendingUserMessages)
}

/** The chats made from here on other machines that their lists may not name yet. */
export function pendingNewChats(): readonly PendingNewChat[] {
  return drawnMade
}

/** `pendingNewChats`, kept current. */
export function usePendingNewChats(): readonly PendingNewChat[] {
  return useSyncExternalStore(subscribe, pendingNewChats)
}

const NO_MESSAGES: ReadonlyMap<string, PendingUserMessage> = new Map()

/**
 * Each row, wearing the changes asked of its chat that its list does not say
 * yet, and placed by the messages sent to it that its list does not say yet.
 * The rows come most recently written to first, and a row a message moved is
 * placed again by the same rule.
 */
export function withPendingChatChanges(
  rows: readonly RemoteConversation[],
  pending: ReadonlyMap<string, PendingChatChange>,
  messages: ReadonlyMap<string, PendingUserMessage> = NO_MESSAGES,
): readonly RemoteConversation[] {
  if (pending.size === 0 && messages.size === 0) return rows
  let moved = false
  const worn = rows.map((row) => {
    const key = pendingChatKey(row.route, row.workspaceId)
    const asked = pending.get(key)?.facts
    const message = messages.get(key)
    if (!asked && !message) return row
    let next = row
    if (asked) {
      const { autoCompactOn, ...facts } = asked
      next = {
        ...next,
        ...facts,
        ...(autoCompactOn !== undefined && next.autoCompact
          ? { autoCompact: { ...next.autoCompact, on: autoCompactOn } }
          : {}),
      }
    }
    if (message && message.at > next.recencyAt) {
      moved = true
      next = { ...next, recencyAt: message.at, lastUserMessageAt: Math.max(next.lastUserMessageAt ?? 0, message.at) }
    }
    return next
  })
  return moved ? worn.sort((a, b) => b.recencyAt - a.recencyAt) : worn
}

/** Forget every change held (tests). */
export function resetPendingChatChanges(): void {
  held.clear()
  sent.clear()
  made.clear()
  holders.clear()
  publish()
}

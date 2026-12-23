import { createStore } from 'zustand/vanilla'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'

export const MAX_DRAFT_CHARS = 120_000
export const MAX_COMPOSER_DRAFTS = 200
// All drafts together stay well inside the origin's storage quota, which other
// renderer stores share: at 200 × 120k characters the blob alone would exceed it.
export const MAX_TOTAL_DRAFT_CHARS = 1_000_000
// Writes rewrite the whole blob, so a burst of edits and reads lands as one.
const WRITE_DELAY_MS = 250
export type { ConversationMentionRef as ComposerMentionRef } from '../../../../../shared/conversation/mentions'
import {
  parseConversationMentions,
  type ConversationMentionRef as ComposerMentionRef,
} from '../../../../../shared/conversation/mentions'
import { clipKeepingQuotes } from '../../../../../shared/chat-quotes'
import { forgottenEnvironments, isForgottenChat, isForgottenChatKey } from '../../../studio/forgottenEnvironments'
import { chatMemoryKey } from './chatMemoryKeys'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
// `files` are the files attached by path (the composer's file cards), local to
// this device like the rest of the draft; the agent receives them as paths
// after the words when the draft is sent.
export type ComposerDraft = {
  text: string
  skillIds: string[]
  mentions: ComposerMentionRef[]
  files: string[]
  updatedAt: number
}
export const EMPTY_DRAFT: ComposerDraft = { text: '', skillIds: [], mentions: [], files: [], updatedAt: 0 }

/**
 * A message the composer sent and Studio has not yet answered: kept until it
 * does, so a reload or a restart in between finds it, and either sees it in
 * the chat's log or gives it back with a notice. Never lost unseen, and never
 * sent twice: given back, it keeps its command id, which a send of the same
 * words reuses, so Studio answers a late copy from its receipt.
 */
export type PendingComposerSend = {
  text: string
  skillIds: string[]
  mentions: ComposerMentionRef[]
  files: string[]
  /** Its pictures, when they fit beside the drafts (`MAX_PENDING_PICTURE_CHARS`). */
  attachments: ConversationImageAttachment[]
  /** How many of its pictures did not fit, and are named as lost when it is given back. */
  picturesNotKept: number
  commandId: string
  /** The id its `user_message` echoes, by which the chat's log shows it landed. */
  localTurnId: string
  /** Whether it went from the composer (else: a first message, Retry, a queued message). */
  fromDraft: boolean
  at: number
  /** Given back to the composer already: kept only for its command id. */
  restored?: true
}
/**
 * A message that the person sent while the chat could not take it yet (its
 * machine was not answering, or a turn was at work), which waits in the chat
 * view's queue. It is kept in storage as well, so that closing the chat, a
 * reload or a quit does not lose it: the next view of the chat takes it back.
 * Each chat's are one entry (`QUEUED_ENTRY`), a list in the order they go (a
 * window from before the list kept one message there, read as a list of one),
 * read and written straight through, never held in a window's memory: another
 * window that takes it (a chat moved to a new window) leaves this one nothing
 * to put back, or to write back with the drafts.
 */
export type QueuedComposerTurn = {
  text: string
  skillIds: string[]
  mentions: ComposerMentionRef[]
  files: string[]
  /** Its pictures, when they fit beside the drafts (`MAX_PENDING_PICTURE_CHARS`). */
  attachments: ConversationImageAttachment[]
  /** How many of its pictures did not fit, and are named as lost when it is put back. */
  picturesNotKept: number
  at: number
}
/** The most a pending send's pictures may take in storage, which every draft shares. */
export const MAX_PENDING_PICTURE_CHARS = 600_000
/** Where each chat's queued turns are kept: this, then the chat's key (`chatMemoryKey`). */
export const QUEUED_ENTRY = 'builddog-conversation-queued:'
const MAX_PENDING_SENDS = 50
const MAX_DRAFT_FILES = 50
// Filed under the chat's address and the agent (`chatMemoryKey`). A blob from
// before addresses (version 1) filed them under the window's record id
// instead; `rekey` moves those once the records and environment ids are known.
const keyOf = chatMemoryKey

function normalizeDraft(value: unknown): ComposerDraft | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<ComposerDraft>
  if (typeof raw.text !== 'string' || typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return null
  return {
    text: clipKeepingQuotes(raw.text, MAX_DRAFT_CHARS),
    skillIds: Array.isArray(raw.skillIds)
      ? raw.skillIds.filter((id): id is string => typeof id === 'string' && id.length <= 4096).slice(0, 32)
      : [],
    mentions: parseConversationMentions(raw.mentions) ?? [],
    files: Array.isArray(raw.files)
      ? raw.files
          .filter(
            (path): path is string => typeof path === 'string' && path.length <= 4096 && !/[\u0000-\u001f]/u.test(path),
          )
          .slice(0, MAX_DRAFT_FILES)
      : [],
    updatedAt: raw.updatedAt,
  }
}
const isString = (value: unknown): value is string => typeof value === 'string'

function normalizePictures(value: unknown): ConversationImageAttachment[] {
  return Array.isArray(value)
    ? value.filter(
        (picture): picture is ConversationImageAttachment =>
          Boolean(picture) &&
          isString(picture.id) &&
          isString(picture.mediaType) &&
          isString(picture.dataBase64) &&
          typeof picture.byteLength === 'number',
      )
    : []
}

const picturesNotKeptOf = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)

function normalizeQueuedTurn(value: unknown): QueuedComposerTurn | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<QueuedComposerTurn>
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return null
  const draft = normalizeDraft({ ...raw, updatedAt: raw.at })
  if (!draft) return null
  const { updatedAt: _updatedAt, ...words } = draft
  const turn: QueuedComposerTurn = {
    ...words,
    attachments: normalizePictures(raw.attachments),
    picturesNotKept: picturesNotKeptOf(raw.picturesNotKept),
    at: raw.at,
  }
  return isEmptyQueuedTurn(turn) ? null : turn
}

// A chat's entry as this version writes it, or the one turn an older one wrote.
const normalizeQueuedTurns = (value: unknown): QueuedComposerTurn[] =>
  (Array.isArray(value) ? value : [value])
    .map(normalizeQueuedTurn)
    .filter((turn): turn is QueuedComposerTurn => turn !== null)

const isEmptyQueuedTurn = (turn: QueuedComposerTurn) =>
  !turn.text &&
  !turn.skillIds.length &&
  !turn.mentions.length &&
  !turn.files.length &&
  !turn.attachments.length &&
  !turn.picturesNotKept

function normalizePendingSend(value: unknown): PendingComposerSend | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<PendingComposerSend>
  if (!isString(raw.text) || !isString(raw.commandId) || !isString(raw.localTurnId)) return null
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return null
  const draft = normalizeDraft({ ...raw, updatedAt: raw.at })
  if (!draft) return null
  return {
    text: draft.text,
    skillIds: draft.skillIds,
    mentions: draft.mentions,
    files: draft.files,
    attachments: normalizePictures(raw.attachments),
    picturesNotKept: picturesNotKeptOf(raw.picturesNotKept),
    commandId: raw.commandId,
    localTurnId: raw.localTurnId,
    fromDraft: raw.fromDraft === true,
    at: raw.at,
    ...(raw.restored === true ? { restored: true as const } : {}),
  }
}
// The newest pending sends (or queued turns), a bounded number of them.
function boundedSends<T extends { at: number }>(records: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(records)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_PENDING_SENDS),
  )
}

// Most recently used first, dropping the rest once either the draft count or
// the character budget is spent. The newest draft is always kept.
function bounded(records: Record<string, ComposerDraft>): Record<string, ComposerDraft> {
  let chars = 0
  const kept: [string, ComposerDraft][] = []
  for (const entry of Object.entries(records).sort((a, b) => b[1].updatedAt - a[1].updatedAt)) {
    chars += draftChars(entry[1])
    if (kept.length >= MAX_COMPOSER_DRAFTS || (kept.length > 0 && chars > MAX_TOTAL_DRAFT_CHARS)) break
    kept.push(entry)
  }
  return Object.fromEntries(kept)
}
const draftChars = (draft: ComposerDraft) =>
  draft.text.length +
  JSON.stringify(draft.skillIds).length +
  JSON.stringify(draft.mentions).length +
  JSON.stringify(draft.files).length

/**
 * Storage that coalesces writes, and when the quota refuses one keeps the most
 * recently used drafts that fit. `evicted` hears which drafts had to go, so the
 * store forgets them too: otherwise every later write would serialise them
 * again and repeat the search. `failed` reports whether the last write landed,
 * for the composer's warning; `flush` writes now.
 */
/** A persisted envelope without the drafts and pending sends of a removed machine's chats. */
function withoutForgottenChats(blob: string): string {
  const forgotten = forgottenEnvironments()
  if (Object.keys(forgotten).length === 0) return blob
  try {
    const envelope = JSON.parse(blob) as { state?: { drafts?: object; sends?: object } }
    const state = envelope.state
    if (!state) return blob
    const kept = (records: object | undefined) =>
      records && Object.fromEntries(Object.entries(records).filter(([key]) => !isForgottenChatKey(key, forgotten)))
    return JSON.stringify({ ...envelope, state: { ...state, drafts: kept(state.drafts), sends: kept(state.sends) } })
  } catch {
    return blob
  }
}

function draftStorage(storage: StateStorage, evicted: (keys: string[]) => void) {
  let pending: { name: string; value: string } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let failed = false
  const listeners = new Set<() => void>()
  const report = (next: boolean) => {
    if (next === failed) return
    failed = next
    for (const listener of listeners) listener()
  }
  const attempt = (name: string, value: string) => {
    try {
      storage.setItem(name, value)
      return true
    } catch {
      return false
    }
  }
  const write = (name: string, queued: string) => {
    // Serialised when the write was queued: a machine removed since, in any
    // window, is left out here, at the last moment before the bytes land.
    const value = withoutForgottenChats(queued)
    if (attempt(name, value)) return report(false)
    const fitted = writeNewestThatFit(value, (blob) => attempt(name, blob))
    if (!fitted) return report(true)
    report(false)
    evicted(fitted.dropped)
    // Forgetting the evicted drafts re-persists exactly what was just written.
    if (pending?.name === name) cancelPending()
  }
  const cancelPending = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = null
  }
  const flush = () => {
    const next = pending
    cancelPending()
    if (next) write(next.name, next.value)
  }
  const wrapped: StateStorage = {
    getItem: (name) => (pending?.name === name ? pending.value : storage.getItem(name)),
    setItem: (name, value) => {
      pending = { name, value }
      timer ??= setTimeout(flush, WRITE_DELAY_MS)
    },
    removeItem: (name) => {
      if (pending?.name === name) pending = null
      storage.removeItem(name)
    },
  }
  return {
    storage: wrapped,
    flush,
    failed: () => failed,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/**
 * Writes the persisted envelope with only its most recently used drafts, as
 * many as the quota takes. Fewer drafts is always a smaller blob, so the cut is
 * binary-searched: a handful of attempts rather than one per draft. The newest
 * draft (the one being edited) is never given up. Null when not even that one
 * fits, or the envelope is not ours; the stored value is then left as it was,
 * because a refused write changes nothing.
 */
function writeNewestThatFit(blob: string, tryWrite: (blob: string) => boolean): { dropped: string[] } | null {
  let envelope: { state?: { drafts?: Record<string, ComposerDraft> } }
  try {
    envelope = JSON.parse(blob)
  } catch {
    return null
  }
  const drafts = envelope.state?.drafts
  if (!drafts) return null
  const newestFirst = Object.entries(drafts).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  const withNewest = (count: number) =>
    JSON.stringify({
      ...envelope,
      state: { ...envelope.state, drafts: Object.fromEntries(newestFirst.slice(0, count)) },
    })
  // Successes only ever raise `low`, so the last write that landed is the
  // largest count that fits.
  let fits = 0
  let low = 1
  let high = newestFirst.length - 1
  while (low <= high) {
    const count = (low + high) >> 1
    if (tryWrite(withNewest(count))) {
      fits = count
      low = count + 1
    } else high = count - 1
  }
  return fits ? { dropped: newestFirst.slice(fits).map(([key]) => key) } : null
}

type DraftState = {
  drafts: Record<string, ComposerDraft>
  /** Each chat's send not yet answered, or given back (`PendingComposerSend`). */
  sends: Record<string, PendingComposerSend>
  /** Let go of every draft and pending send filed under a key `isGone` names (`chatMemoryKey`). */
  forgetChats(isGone: (key: string) => boolean): void
  readSend(chat: string, agentId: string): PendingComposerSend | null
  /** Keep (or, with null, let go of) the chat's pending send. */
  putSend(chat: string, agentId: string, send: PendingComposerSend | null): void
  /** The turns that wait in the chat's queue (`QueuedComposerTurn`), in order, as storage holds them now. */
  readQueued(chat: string, agentId: string): QueuedComposerTurn[]
  /** Keep the turns that wait in the chat's queue, or with none let go of its entry. */
  putQueued(chat: string, agentId: string, turns: readonly QueuedComposerTurn[]): void
  read(chat: string, agentId: string): ComposerDraft
  // `files` may be left out by a caller that seeds a draft with words alone (a fork, an opener).
  put(chat: string, agentId: string, draft: Omit<ComposerDraft, 'updatedAt' | 'files'> & { files?: string[] }): void
  remove(chat: string, agentId: string): void
}

// Every `chat` below is the chat's address (`formatChatAddress`).
/** Like other renderer view stores, only a validated, versioned data envelope persists. */
export function createComposerDraftStore(storage: StateStorage, now = Date.now) {
  // Keep a total access order even when several drafts are touched in one
  // millisecond, or the device clock moves backwards after a restart.
  const nextAccess = (records: Record<string, ComposerDraft>) =>
    Math.max(now(), ...Object.values(records).map((draft) => draft.updatedAt + 1))
  const persisted = draftStorage(storage, (keys) =>
    store.setState((state) => {
      const drafts = { ...state.drafts }
      for (const key of keys) delete drafts[key]
      return { drafts }
    }),
  )
  // The queued turns, each under its own entry (`QUEUED_ENTRY`). Web storage
  // lists its entries; a storage that cannot (this page's memory) keeps one
  // per chat and lets go of it when it is taken.
  const listed = storage as Partial<Pick<Storage, 'key' | 'length'>>
  const queuedKeys = (): string[] => {
    if (typeof listed.key !== 'function' || typeof listed.length !== 'number') return []
    const keys: string[] = []
    for (let index = 0; index < listed.length; index += 1) {
      const name = listed.key(index)
      if (name?.startsWith(QUEUED_ENTRY)) keys.push(name.slice(QUEUED_ENTRY.length))
    }
    return keys
  }
  const removeQueued = (key: string) => {
    try {
      storage.removeItem(QUEUED_ENTRY + key)
    } catch {
      // Nothing to do: the next take reads it, and lets go of it again.
    }
  }
  const readQueuedEntry = (key: string): QueuedComposerTurn[] => {
    try {
      const raw = storage.getItem(QUEUED_ENTRY + key)
      return typeof raw === 'string' ? normalizeQueuedTurns(JSON.parse(raw)) : []
    } catch {
      return []
    }
  }
  const store = createStore<DraftState>()(
    persist(
      (set, get) => ({
        drafts: {},
        sends: {},
        forgetChats: (isGone) => {
          const { drafts, sends } = get()
          const kept = <T>(records: Record<string, T>) =>
            Object.fromEntries(Object.entries(records).filter(([key]) => !isGone(key)))
          const nextDrafts = kept(drafts)
          const nextSends = kept(sends)
          if (
            Object.keys(nextDrafts).length !== Object.keys(drafts).length ||
            Object.keys(nextSends).length !== Object.keys(sends).length
          )
            set({ drafts: nextDrafts, sends: nextSends })
          for (const key of queuedKeys()) if (isGone(key)) removeQueued(key)
        },
        readSend: (chat, agentId) => get().sends[keyOf(chat, agentId)] ?? null,
        putSend: (chat, agentId, send) =>
          set((state) => {
            // A removed machine's chat keeps nothing new here (`forgottenEnvironments.ts`).
            if (send && isForgottenChat(chat)) return state
            const sends = { ...state.sends }
            if (send) sends[keyOf(chat, agentId)] = send
            else delete sends[keyOf(chat, agentId)]
            return { sends: boundedSends(sends) }
          }),
        readQueued: (chat, agentId) => {
          const key = keyOf(chat, agentId)
          // A removed machine's chat keeps nothing here (`forgottenEnvironments.ts`).
          if (isForgottenChat(chat)) {
            removeQueued(key)
            return []
          }
          return readQueuedEntry(key)
        },
        putQueued: (chat, agentId, turns) => {
          const key = keyOf(chat, agentId)
          if (!turns.length || isForgottenChat(chat)) {
            removeQueued(key)
            return
          }
          try {
            storage.setItem(QUEUED_ENTRY + key, JSON.stringify(turns))
          } catch {
            // Storage is full: they still wait in the view's queue.
            return
          }
          // The newest ones, a bounded number of them, as with pending sends.
          const newest = boundedSends(
            Object.fromEntries(
              queuedKeys().flatMap((other) => {
                const latest = readQueuedEntry(other).at(-1)
                return latest ? [[other, latest] as const] : []
              }),
            ),
          )
          for (const other of queuedKeys()) if (!(other in newest)) removeQueued(other)
        },
        read: (chat, agentId) => {
          const key = keyOf(chat, agentId)
          const records = get().drafts
          const saved = records[key]
          if (!saved) return EMPTY_DRAFT
          const touched = { ...saved, updatedAt: nextAccess(records) }
          set({ drafts: { ...records, [key]: touched } })
          return touched
        },
        put: (chat, agentId, draft) => {
          if (isForgottenChat(chat)) return
          const value = normalizeDraft({ ...draft, updatedAt: nextAccess(get().drafts) })!
          if (!value.text && !value.skillIds.length && !value.mentions.length && !value.files.length) {
            get().remove(chat, agentId)
            return
          }
          set((state) => ({ drafts: bounded({ ...state.drafts, [keyOf(chat, agentId)]: value }) }))
        },
        remove: (chat, agentId) =>
          set((state) => {
            const drafts = { ...state.drafts }
            delete drafts[keyOf(chat, agentId)]
            return { drafts }
          }),
      }),
      {
        name: 'builddog-conversation-drafts',
        // 2: filed by the chat's address. A version 1 blob reads as it is: its
        // keys name no address, so nothing reads them and they age out.
        version: 2,
        migrate: (persisted) => persisted as DraftState,
        storage: createJSONStorage(() => persisted.storage),
        partialize: (state) => ({ drafts: state.drafts, sends: state.sends }),
        merge: (persisted, current) => {
          const forgotten = forgottenEnvironments()
          const raw = persisted && typeof persisted === 'object' && 'drafts' in persisted ? persisted.drafts : null
          const drafts: Record<string, ComposerDraft> = Object.create(null)
          if (raw && typeof raw === 'object')
            for (const [key, candidate] of Object.entries(raw)) {
              // A removed machine's chat is not read back, whatever wrote it.
              if (isForgottenChatKey(key, forgotten)) continue
              const value = normalizeDraft(candidate)
              if (value) drafts[key] = value
            }
          const rawSends = persisted && typeof persisted === 'object' && 'sends' in persisted ? persisted.sends : null
          const sends: Record<string, PendingComposerSend> = Object.create(null)
          if (rawSends && typeof rawSends === 'object')
            for (const [key, candidate] of Object.entries(rawSends)) {
              if (isForgottenChatKey(key, forgotten)) continue
              const value = normalizePendingSend(candidate)
              if (value) sends[key] = value
            }
          return { ...current, drafts: bounded(drafts), sends: boundedSends(sends) }
        },
      },
    ),
  )
  return Object.assign(store, {
    flushDrafts: persisted.flush,
    draftWriteFailed: persisted.failed,
    subscribeDraftWrites: persisted.subscribe,
  })
}
let sharedStore: ReturnType<typeof createComposerDraftStore> | undefined
export function composerDraftStore() {
  return (sharedStore ??= createComposerDraftStore(window.localStorage))
}

import { parseConversationWireEvent } from '../../../../packages/conversation-protocol/src/public'
import { formatChatAddress, isChatAddress } from '../../../../packages/studio-protocol/src/environment'
import type { ConversationEvent } from '../../../shared/conversation-runtime'
import { copy } from '../../../shared/copy'

// Each chat on another machine as this window last saw it: its newest turns
// in the timeline's own events, kept in the window's IndexedDB, in a database
// of its own beside the machine's last-known list (`environmentChatsCache.ts`,
// which this leaves as it is, so a build without this still reads it), by the chat's
// address and agent. A chat opened while its machine is not connected, or is
// still connecting, is drawn from here, read only, until the machine answers
// and its live stream replaces it (`useConversationSession.ts`). This
// computer's own chats are always live and keep none.
//
// What is kept is bounded: each chat's last `SNAPSHOT_TURNS` turns, fewer if
// they weigh more than `SNAPSHOT_MAX_BYTES`, and none when its newest turn
// alone does; at most `SNAPSHOTS_MAX_ROWS` chats and `SNAPSHOTS_MAX_BYTES`
// across all machines, none older than `SNAPSHOTS_MAX_AGE_MS`. The caps are
// walked once per batch of saves, which trims a batch below them, so they hold
// between walks; the batch count is in the database, so windows share it.
//
// Nothing here is read across a change of what is stored, and nothing torn is
// read: an entry of another version, of other ids, too large or not JSON is
// deleted and read as none, never thrown. Removing a machine (forgetting it,
// unpairing it) drops its chats' snapshots with its list, and a chat its
// machine no longer lists loses its own when the live list arrives. A machine
// only missing from the environment list for a while (a slow start, a
// distribution turned off) keeps them. They stay
// on this computer: nothing sends them anywhere.

/** Bump when what is stored changes shape: snapshots of any other version are dropped. */
export const CHAT_SNAPSHOT_VERSION = 1

/** How many of a chat's newest turns are kept: the window a live open reads first. */
export const SNAPSHOT_TURNS = 10
/** What one chat's snapshot may weigh as JSON. */
export const SNAPSHOT_MAX_BYTES = 4 * 1024 * 1024
/** How many chats' snapshots are kept, across every machine. */
export const SNAPSHOTS_MAX_ROWS = 256
/** What every snapshot together may weigh. */
export const SNAPSHOTS_MAX_BYTES = 32 * 1024 * 1024
/** How old a snapshot may be before it is not drawn, and is pruned. */
export const SNAPSHOTS_MAX_AGE_MS = 30 * 24 * 60 * 60_000
/** The caps are walked once per this many saves, or this many bytes saved. */
const PRUNE_BATCH_ROWS = 32
const PRUNE_BATCH_BYTES = 1024 * 1024

/** A chat on another machine as this window last saw it. */
export type ChatSnapshot = {
  environmentId: string
  chatId: string
  agentId: string
  /** Epoch ms it was saved: the conversation is as of then. */
  savedAt: number
  /** What the chat was called then. */
  title?: string
  /** Its newest turns, in sequence order. */
  events: ConversationEvent[]
}

export type EnvironmentChatSnapshots = {
  /** The chat's snapshot, or null for none (or one that could not be read, which is dropped). */
  load(address: { environmentId: string; chatId: string }, agentId: string): Promise<ChatSnapshot | null>
  /**
   * Keep the chat as it is now, bounded; one too large to keep drops its older
   * copy. `since` is when the conversation it comes from was first read: one
   * read before its machine was removed is refused, even once it is back.
   */
  save(snapshot: Omit<ChatSnapshot, 'savedAt'> & { since?: number }): Promise<void>
  /**
   * Drop a removed environment's snapshots; a save for it is refused until a
   * list asked after this answers. `at` is when it was removed (now by default).
   */
  forget(environmentId: string, at?: number): Promise<void>
  /** Drop the snapshots of an environment's chats it no longer lists. */
  keepChats(environmentId: string, chatIds: ReadonlySet<string>): Promise<void>
  /**
   * A list of the environment's chats asked at `askedAt` answered: a removal
   * before that is over, and saves read since are kept again. Any answered
   * list says so, whether or not the machine could say what it holds whole.
   */
  admit(environmentId: string, askedAt: number): Promise<void>
}

/**
 * Whether a conversation is at rest: no turn is running, so nothing in it is
 * waiting on an answer (an approval, a question) that a snapshot would show as
 * open. Only a conversation at rest is saved.
 */
export function conversationSettled(events: readonly ConversationEvent[]): boolean {
  for (let index = events.length - 1; index >= 0; index--) {
    const type = events[index]!.type
    if (type === 'turn_completed' || type === 'turn_failed' || type === 'session_closed') return true
    if (type === 'turn_started' || type === 'user_message') return false
  }
  return true
}

/** What a string weighs as UTF-8. */
function utf8Length(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      index++
    } else bytes += 3
  }
  return bytes
}

/**
 * The stored form of a snapshot, bounded: its last `turns` turns (a turn
 * starts at its `user_message`), fewer while they weigh more than `maxBytes`.
 * Null when the newest turn alone does.
 */
export function encodeChatSnapshot(
  snapshot: ChatSnapshot,
  bounds: { turns?: number; maxBytes?: number } = {},
): { payload: string; bytes: number } | null {
  const turns = bounds.turns ?? SNAPSHOT_TURNS
  const maxBytes = bounds.maxBytes ?? SNAPSHOT_MAX_BYTES
  const { events, ...meta } = snapshot
  // Each turn's first event, oldest first; what comes before the first is
  // part of it. Found before anything is encoded, so only the turns that may
  // be kept are: a chat whose earlier turns were paged in is not encoded whole.
  const starts: number[] = []
  for (let index = 0; index < events.length; index++) if (events[index]!.type === 'user_message') starts.push(index)
  if (starts[0] !== 0) starts.unshift(0)
  let first = Math.max(0, starts.length - turns)
  const from = starts[first]!
  const encoded = events.slice(from).map((event) => JSON.stringify(event))
  const weights = encoded.map(utf8Length)
  // The envelope, with the events spliced in where its empty list is.
  const head = JSON.stringify({ version: CHAT_SNAPSHOT_VERSION, ...meta, events: [] })
  let total = utf8Length(head)
  for (const weight of weights) total += weight + 1
  while (total > maxBytes) {
    if (first >= starts.length - 1) return null
    for (let index = starts[first]!; index < starts[first + 1]!; index++) total -= weights[index - from]! + 1
    first += 1
  }
  const kept = encoded.slice(starts[first]! - from)
  // Each event was counted with a comma after it; the last has none.
  return { payload: `${head.slice(0, -3)}[${kept.join(',')}]}`, bytes: total - (kept.length ? 1 : 0) }
}

/** The farthest a `Date` reaches either side of 1970, in ms. */
const DATE_LIMIT_MS = 8.64e15

/**
 * Whether every time in a value is one a `Date` can hold: each number under
 * a name that says it is a time (`createdAt`, `endedAt`, `at`, …), however
 * deep in the event's payload. A step's clock formats them, and one out of
 * range throws there.
 */
function timesHold(value: unknown, depth = 0): boolean {
  if (value === null || typeof value !== 'object' || depth > 8) return true
  for (const [name, inner] of Object.entries(value)) {
    if (typeof inner === 'number' && (name === 'at' || /[a-z]At$/.test(name)))
      if (!Number.isFinite(inner) || Math.abs(inner) > DATE_LIMIT_MS) return false
    if (typeof inner === 'object' && !timesHold(inner, depth + 1)) return false
  }
  return true
}

/** How far ahead of this computer's clock a saved time may be, for a clock set back since. */
const SAVED_AT_SKEW_MS = 5 * 60_000

/**
 * A stored entry as this build reads it, or null for one of another version,
 * other ids, too old, too large or torn. What the wrapper says is not taken
 * on its word: the payload is weighed itself, its own time is checked, and
 * every event is read as the protocol reads one off the wire.
 */
function decodeChatSnapshot(
  value: unknown,
  address: { environmentId: string; chatId: string },
  agentId: string,
  now: number,
): ChatSnapshot | null {
  const stored = value as Partial<StoredEntry> | null | undefined
  if (!stored || typeof stored !== 'object' || typeof stored.payload !== 'string') return null
  const savedWhen = (at: unknown): at is number =>
    typeof at === 'number' && Number.isFinite(at) && at >= now - SNAPSHOTS_MAX_AGE_MS && at <= now + SAVED_AT_SKEW_MS
  if (!savedWhen(stored.savedAt)) return null
  if (stored.payload.length > SNAPSHOT_MAX_BYTES || utf8Length(stored.payload) > SNAPSHOT_MAX_BYTES) return null
  let parsed: Partial<Omit<ChatSnapshot, 'events'>> & { version?: unknown; events?: unknown }
  try {
    parsed = JSON.parse(stored.payload) as typeof parsed
  } catch {
    return null
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== CHAT_SNAPSHOT_VERSION ||
    parsed.environmentId !== address.environmentId ||
    parsed.chatId !== address.chatId ||
    parsed.agentId !== agentId ||
    parsed.savedAt !== stored.savedAt ||
    (parsed.title !== undefined && typeof parsed.title !== 'string') ||
    !Array.isArray(parsed.events)
  )
    return null
  const events: ConversationEvent[] = []
  for (const each of parsed.events) {
    const event = parseConversationWireEvent(each)
    // Every event the view draws came with its place in the log.
    if (!event || event.seq === undefined || !timesHold(event)) return null
    events.push(event as ConversationEvent)
  }
  return {
    environmentId: parsed.environmentId,
    chatId: parsed.chatId,
    agentId: parsed.agentId,
    savedAt: stored.savedAt,
    ...(parsed.title ? { title: parsed.title } : {}),
    events,
  }
}

/** One stored snapshot: what the caps read (`savedAt`, `bytes`) beside the payload. */
type StoredEntry = {
  environmentId: string
  chatId: string
  agentId: string
  savedAt: number
  bytes: number
  payload: string
}

/** The database the snapshots live in, beside the last-known lists' own. */
export const CHAT_SNAPSHOTS_DB = 'sprintengine-chat-snapshots'
/** The snapshots, by chat address and agent. */
export const CHAT_SNAPSHOT_STORE = 'chats'
/** The snapshots by when each was saved and what it weighs: what the caps walk. */
const SAVED_INDEX = 'saved'
/**
 * What the store keeps about itself: the batch count, and what was dropped
 * and must not come back. A machine forgotten (`forgotten:<environmentId>`)
 * and a chat its machine stopped listing (`removed:<environmentId>:<chatId>`)
 * refuse every save until they are listed again, whichever window saves:
 * a pane closing late in another window must not bring back what this one
 * dropped. A machine forgotten is listed again only by a list of its chats
 * asked for after it was forgotten. Each is written in the transaction
 * that drops the snapshots, and each save reads them in its own.
 */
const MARK_STORE = 'marks'
/** The count of saves since the caps were last walked. */
const BATCH_KEY = 'batch'
const forgottenKey = (environmentId: string) => `forgotten:${environmentId}`
/** A machine's removal: when, and when a list asked after it said the machine was back. */
type Removal = { at: number; backAt?: number }
/**
 * Whether a save may land over a removal: none, or the machine is back and
 * the save's conversation was first read after the removal.
 */
function outlivesRemoval(mark: unknown, since: number | undefined): boolean {
  if (mark === undefined || mark === null) return true
  const removal = mark as Partial<Removal>
  return (
    typeof removal.at === 'number' && typeof removal.backAt === 'number' && since !== undefined && since > removal.at
  )
}
const removedKey = (environmentId: string, chatId: string) => `removed:${environmentId}:${chatId}`
/** The chats a machine's newest list named (`{ at, ids }`): one it names no more is marked removed, kept or not. */
const listedKey = (environmentId: string) => `listed:${environmentId}`
type Batch = { rows: number; bytes: number }
const isBatch = (value: unknown): value is Batch =>
  value !== null &&
  typeof value === 'object' &&
  typeof (value as Batch).rows === 'number' &&
  typeof (value as Batch).bytes === 'number'

/**
 * A snapshot's key: its chat's address, then its agent. Neither an
 * environment id nor a chat id carries `:` or `/`, so a key says both.
 */
function snapshotKey(address: { environmentId: string; chatId: string }, agentId: string): string {
  return `${formatChatAddress(address)}/${agentId}`
}
/** The environment and chat a key names. */
function keyParts(key: string): { environmentId: string; chatId: string } {
  const colon = key.indexOf(':')
  const slash = key.indexOf('/', colon + 1)
  return { environmentId: key.slice(0, colon), chatId: key.slice(colon + 1, slash < 0 ? undefined : slash) }
}

/** The snapshots' database, opened once and again after it closes; an open another window blocks is refused. */
function openChatSnapshotsDatabase(factory: IDBFactory, name: string): () => Promise<IDBDatabase> {
  let opened: Promise<IDBDatabase> | null = null
  return () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(CHAT_SNAPSHOT_STORE))
          db.createObjectStore(CHAT_SNAPSHOT_STORE).createIndex(SAVED_INDEX, ['savedAt', 'bytes'])
        if (!db.objectStoreNames.contains(MARK_STORE)) db.createObjectStore(MARK_STORE)
      }
      request.onsuccess = () => {
        const db = request.result
        // A window of a newer build upgrading the database waits on this one.
        db.onversionchange = () => {
          db.close()
          opened = null
        }
        resolve(db)
      }
      request.onerror = () =>
        reject(request.error ?? new Error(copy.studio.environmentChatSnapshots.theChatSnapshotStoreDid))
      request.onblocked = () => reject(new Error(copy.studio.environmentChatSnapshots.theChatSnapshotStoreIs))
    }).catch((error: unknown) => {
      opened = null
      throw error
    }))
}

/** The window's snapshots: an IndexedDB database of their own, beside the last-known lists'. */
export function indexedDbEnvironmentChatSnapshots(
  factory: IDBFactory,
  options: { name?: string; now?: () => number } = {},
): EnvironmentChatSnapshots {
  const database = openChatSnapshotsDatabase(factory, options.name ?? CHAT_SNAPSHOTS_DB)
  const now = options.now ?? Date.now
  const run = <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore, marks: IDBObjectStore) => IDBRequest<T> | void,
  ): Promise<T | undefined> =>
    database().then(
      (db) =>
        new Promise<T | undefined>((resolve, reject) => {
          const transaction = db.transaction([CHAT_SNAPSHOT_STORE, MARK_STORE], mode)
          const request = work(transaction.objectStore(CHAT_SNAPSHOT_STORE), transaction.objectStore(MARK_STORE))
          transaction.oncomplete = () => resolve(request ? request.result : undefined)
          transaction.onabort = () =>
            reject(transaction.error ?? new Error(copy.studio.environmentChatSnapshots.theChatSnapshotStoreRefused))
        }),
    )
  // Every snapshot its test says to drop, deleted in one transaction with
  // the mark that keeps it from coming back; a key of no snapshot goes too.
  // Then the marks are walked: `unmark` says which are listed again. Keys
  // only: at most a few hundred.
  // `prepare` runs first in the same transaction, and may mark more before
  // the walk (what it reads arrives on its own request, so it says when).
  const dropKeys = (
    drop: (parts: { environmentId: string; chatId: string }) => string | null,
    unmark: (mark: string) => boolean,
    alsoMark: readonly string[] = [],
    prepare: (marks: IDBObjectStore, at: number, then: () => void) => void = (_marks, _at, then) => then(),
    /** When `alsoMark`'s marks say it happened: now, unless the caller knows better. */
    markedAt?: number,
  ) =>
    run('readwrite', (store, marks) => {
      const at = now()
      for (const mark of alsoMark) marks.put({ at: markedAt ?? at }, mark)
      const walkMarks = () => {
        const walk = marks.openCursor()
        walk.onsuccess = () => {
          const mark = walk.result
          if (!mark) return
          const key = String(mark.primaryKey)
          const value = mark.value as { at?: unknown } | null
          const stale = typeof value?.at !== 'number' || value.at < at - SNAPSHOTS_MAX_AGE_MS
          if (key !== BATCH_KEY && (unmark(key) || stale)) marks.delete(mark.primaryKey)
          mark.continue()
        }
      }
      prepare(marks, at, () => {
        const request = store.openKeyCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return walkMarks()
          const key = cursor.primaryKey
          const mark = typeof key === 'string' ? drop(keyParts(key)) : ''
          if (mark !== null) {
            store.delete(key)
            if (mark) marks.put({ at: markedAt ?? at }, mark)
          }
          cursor.continue()
        }
      })
    })

  return {
    load: async (address, agentId) => {
      if (!isChatAddress(address)) return null
      const key = snapshotKey(address, agentId)
      try {
        const stored = await run<unknown>('readonly', (store) => store.get(key))
        if (stored === undefined) return null
        const snapshot = decodeChatSnapshot(stored, address, agentId, now())
        if (!snapshot) await run('readwrite', (store) => store.delete(key))
        return snapshot
      } catch {
        return null
      }
    },
    save: async ({ environmentId, chatId, agentId, title, events, since }) => {
      const address = { environmentId, chatId }
      if (!isChatAddress(address)) return
      const savedAt = now()
      const key = snapshotKey(address, agentId)
      const encoded = encodeChatSnapshot({
        environmentId,
        chatId,
        agentId,
        savedAt,
        ...(title ? { title } : {}),
        events,
      })
      await run('readwrite', (store, marks) => {
        // A machine forgotten, or a chat its machine stopped listing, is not
        // brought back by a save, from this window or another.
        const forgotten = marks.get(forgottenKey(environmentId))
        forgotten.onsuccess = () => {
          if (!outlivesRemoval(forgotten.result, since)) return
          const removed = marks.count(removedKey(environmentId, chatId))
          removed.onsuccess = () => {
            if (removed.result === 0) write(store, marks)
          }
        }
      }).catch(() => undefined)
      function write(store: IDBObjectStore, marks: IDBObjectStore): void {
        // One too large to keep must not leave its older copy to be drawn.
        if (!encoded) {
          store.delete(key)
          return
        }
        const entry: StoredEntry = {
          environmentId,
          chatId,
          agentId,
          savedAt,
          bytes: encoded.bytes,
          payload: encoded.payload,
        }
        store.put(entry, key)
        const batchRequest = marks.get(BATCH_KEY)
        batchRequest.onsuccess = () => {
          const batch: unknown = batchRequest.result
          const rows = (isBatch(batch) ? batch.rows : 0) + 1
          const written = (isBatch(batch) ? batch.bytes : 0) + encoded.bytes
          if (isBatch(batch) && rows < PRUNE_BATCH_ROWS && written < PRUNE_BATCH_BYTES) {
            marks.put({ rows, bytes: written }, BATCH_KEY)
            return
          }
          marks.put({ rows: 0, bytes: 0 }, BATCH_KEY)
          // Newest first: past the caps (less a batch, so they hold until the
          // next walk) or past the age, an entry goes.
          const walk = store.index(SAVED_INDEX).openKeyCursor(null, 'prev')
          let count = 0
          let total = 0
          walk.onsuccess = () => {
            const cursor = walk.result
            if (!cursor) return
            const [rowSavedAt, rowBytes] = cursor.key as [number, number]
            count += 1
            total += rowBytes
            if (
              count > SNAPSHOTS_MAX_ROWS - PRUNE_BATCH_ROWS ||
              total > SNAPSHOTS_MAX_BYTES - PRUNE_BATCH_BYTES ||
              rowSavedAt < savedAt - SNAPSHOTS_MAX_AGE_MS
            )
              store.delete(cursor.primaryKey)
            cursor.continue()
          }
        }
      }
    },
    forget: async (environmentId, at) => {
      await dropKeys(
        (parts) => (parts.environmentId === environmentId ? forgottenKey(environmentId) : null),
        (mark) => {
          // Its chats' own marks and what its list named are not needed.
          const [kind, markedEnvironment] = mark.split(':')
          return (kind === 'removed' || kind === 'listed') && markedEnvironment === environmentId
        },
        // Marked even with no snapshot kept: a first save on its way does not bring it in.
        [forgottenKey(environmentId)],
        undefined,
        at,
      ).catch(() => undefined)
    },
    admit: async (environmentId, askedAt) => {
      // The mark stays, with when: a save read before the removal is still refused.
      await run('readwrite', (_store, marks) => {
        const removal = marks.get(forgottenKey(environmentId))
        removal.onsuccess = () => {
          const mark = removal.result as Removal | undefined
          if (mark && typeof mark.at === 'number' && mark.at < askedAt && mark.backAt === undefined)
            marks.put({ ...mark, backAt: askedAt }, forgottenKey(environmentId))
        }
      }).catch(() => undefined)
    },
    keepChats: async (environmentId, chatIds) => {
      await dropKeys(
        (parts) =>
          parts.environmentId === environmentId && !chatIds.has(parts.chatId)
            ? removedKey(environmentId, parts.chatId)
            : null,
        (mark) => {
          const [kind, markedEnvironment, chatId] = mark.split(':')
          return kind === 'removed' && markedEnvironment === environmentId && chatIds.has(chatId ?? '')
        },
        [],
        // A chat its previous list named and this one does not is marked
        // whether or not anything is kept of it yet: a first save still on
        // its way does not bring it in.
        (marks, at, then) => {
          const before = marks.get(listedKey(environmentId))
          before.onsuccess = () => {
            const named = (before.result as { ids?: unknown } | undefined)?.ids
            if (Array.isArray(named))
              for (const chatId of named)
                if (typeof chatId === 'string' && !chatIds.has(chatId))
                  marks.put({ at }, removedKey(environmentId, chatId))
            marks.put({ at, ids: [...chatIds] }, listedKey(environmentId))
            then()
          }
        },
      ).catch(() => undefined)
    },
  }
}

let shared: EnvironmentChatSnapshots | null | undefined
/** This window's snapshots; none outside a browser, so a test keeps nothing between tests. */
export function windowEnvironmentChatSnapshots(): EnvironmentChatSnapshots | null {
  if (shared !== undefined) return shared
  return (shared = typeof indexedDB === 'undefined' ? null : indexedDbEnvironmentChatSnapshots(indexedDB))
}

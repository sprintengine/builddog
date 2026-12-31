import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type SetStateAction } from 'react'
import {
  composerDraftStore,
  createComposerDraftStore,
  MAX_DRAFT_CHARS,
  MAX_PENDING_PICTURE_CHARS,
  type ComposerDraft,
  type PendingComposerSend,
  type QueuedComposerTurn,
} from './draftStore'
import { restoreRefusedText, type QueuedTurn } from './composerQueue'
import { clipKeepingQuotes } from '../../../../../shared/chat-quotes'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { copy } from '../../../../../shared/copy'
import { trimMessageText } from '../../../../../shared/conversation/messageText'

type DraftValue = Omit<ComposerDraft, 'updatedAt'>
export type ComposerDraftMetadata = Pick<DraftValue, 'skillIds' | 'mentions' | 'files'>
const empty = (): DraftValue => ({ text: '', skillIds: [], mentions: [], files: [] })
const isEmpty = (value: DraftValue) =>
  !value.text && !value.skillIds.length && !value.mentions.length && !value.files.length

/** One send, as the composer hands it to `beginDraftSend`. */
export type DraftSendInput = {
  message: string
  /** Sent from the composer, whose draft it clears; else a first message, Retry or a queued message. */
  fromDraft: boolean
  commandId: string
  localTurnId: string
  attachments: ConversationImageAttachment[]
  metadata: ComposerDraftMetadata
}

// The sends this page has out, by command id: a chat view mounted again while
// one is out finds its record, and leaves it to the send.
const sendsOut = new Set<string>()

// Who takes a message that goes back to a chat's queue: the view that has the
// chat open now, by the draft's key.
const openQueues = new Map<string, (turn: QueuedTurn) => void>()

// The pictures that fit beside the drafts in storage, and how many did not.
export function keptPictures(pictures: readonly ConversationImageAttachment[], room = MAX_PENDING_PICTURE_CHARS) {
  const attachments: ConversationImageAttachment[] = []
  let chars = 0
  for (const picture of pictures) {
    if (chars + picture.dataBase64.length > room) continue
    chars += picture.dataBase64.length
    attachments.push(picture)
  }
  return { attachments, picturesNotKept: pictures.length - attachments.length }
}

function pendingRecord(input: DraftSendInput): PendingComposerSend {
  return {
    text: trimMessageText(input.message),
    skillIds: input.metadata.skillIds,
    mentions: input.metadata.mentions,
    files: input.metadata.files,
    ...keptPictures(input.attachments),
    commandId: input.commandId,
    localTurnId: input.localTurnId,
    fromDraft: input.fromDraft,
    at: Date.now(),
  }
}

// The drafts of a composer whose chat has no address yet: its own, in this
// page's memory only, so nothing it held is ever offered to another chat.
function unfiledDrafts() {
  const memory = new Map<string, string>()
  return createComposerDraftStore({
    getItem: (name) => memory.get(name) ?? null,
    setItem: (name, value) => void memory.set(name, value),
    removeItem: (name) => void memory.delete(name),
  })
}

/**
 * A send clears the draft, on screen and in storage, before it leaves; a send
 * that fails puts it back. What it sent is kept in storage as a pending send
 * (`PendingComposerSend`) until Studio answers it, never as a draft: a reload
 * in between finds it, and the chat view settles it against the chat's log
 * (`settlePendingSend`): there, it is let go of; not there, it comes back to
 * the composer with a notice, under its command id, so a late copy Studio
 * still carries out is answered from its receipt rather than run twice.
 *
 * `address` is the chat's (`formatChatAddress`): the draft is the same
 * whichever window record holds the chat's tab.
 */
export function useComposerDraft(address: string | null, agentId: string, prefill = '') {
  // Before its environment has said its id the chat has no address: what the
  // composer holds meanwhile (a first message given back, say; nothing can be
  // typed without a welcome) is kept in memory, filed nowhere, and goes to the
  // address once there is one and no draft is saved there.
  const chat = address ?? ''
  const filed = address !== null
  const [unfiled] = useState(unfiledDrafts)
  const store = filed ? composerDraftStore() : unfiled
  const key = JSON.stringify([chat, agentId])
  const values = useRef(new Map<string, DraftValue>())
  const initial = useMemo(() => {
    const saved = store.getState().read(chat, agentId)
    const held = filed && !saved.updatedAt ? values.current.get(JSON.stringify(['', agentId])) : undefined
    if (held && !isEmpty(held)) return held
    return {
      text: saved.updatedAt ? saved.text : clipKeepingQuotes(prefill, MAX_DRAFT_CHARS),
      skillIds: saved.skillIds,
      mentions: saved.mentions,
      files: saved.files,
    }
  }, [store, chat, agentId, prefill, filed])
  const [state, setState] = useState({ key, value: initial })
  const current = state.key === key ? state.value : initial
  values.current.set(key, current)
  // The draft each send took (null for a send that took none), held in
  // memory, to put back if it fails.
  const pending = useRef(new Map<string, { token: symbol; snapshot: DraftValue | null; commandId: string }>())
  // A send a reload or a restart cut off, found when the chat opened, until
  // the chat view settles it. One still out from this page is the send's own.
  const foundSend = useMemo(() => {
    const send = store.getState().readSend(chat, agentId)
    return send && !send.restored && !sendsOut.has(send.commandId) ? send : null
  }, [store, chat, agentId])
  const [settledSends, setSettledSends] = useState<ReadonlySet<string>>(() => new Set())
  const pendingSend = foundSend && !settledSends.has(foundSend.commandId) ? foundSend : null
  const activeKeys = useRef(new Set<string>())
  // Storage writes land shortly after an edit, so a refused write is reported
  // by the store rather than thrown from the edit that caused it.
  const writeFailed = useSyncExternalStore(store.subscribeDraftWrites, store.draftWriteFailed)
  const persistenceError = writeFailed ? copy.panels.agentChat.useComposerDraft.thisDraftCouldNotBe : null
  const write = useCallback(
    (target: string, workspace: string, agent: string) => {
      store.getState().put(workspace, agent, values.current.get(target) ?? empty())
    },
    [store],
  )
  const flushDraft = useCallback(() => write(key, chat, agentId), [key, chat, agentId, write])
  const update = useCallback(
    (value: DraftValue) => {
      values.current.set(key, value)
      setState({ key, value })
    },
    [key],
  )
  const setDraft = useCallback(
    (value: SetStateAction<string>) => {
      const previous = values.current.get(key) ?? initial
      update({
        ...previous,
        // At the cap, never through a quote's token: a half token is noise.
        text: clipKeepingQuotes(typeof value === 'function' ? value(previous.text) : value, MAX_DRAFT_CHARS),
      })
    },
    [key, initial, update],
  )
  const setDraftMetadata = useCallback(
    (metadata: SetStateAction<ComposerDraftMetadata>) => {
      const previous = values.current.get(key) ?? initial
      update({ ...previous, ...(typeof metadata === 'function' ? metadata(previous) : metadata) })
    },
    [key, initial, update],
  )
  useEffect(() => {
    const timer = window.setTimeout(flushDraft, 400)
    return () => window.clearTimeout(timer)
  }, [current, flushDraft])
  useEffect(() => {
    activeKeys.current.add(key)
    // Leaving the page or the chat cannot wait for the store's write delay.
    const flush = () => {
      write(key, chat, agentId)
      store.flushDrafts()
    }
    window.addEventListener('pagehide', flush)
    return () => {
      flush()
      activeKeys.current.delete(key)
      window.removeEventListener('pagehide', flush)
    }
  }, [key, chat, agentId, write, store])

  const beginDraftSend = useCallback(
    (input: DraftSendInput): symbol => {
      const snapshot = values.current.get(key) ?? initial
      // A queued message is not the user's newer draft.
      const takesDraft = input.fromDraft && trimMessageText(snapshot.text) === trimMessageText(input.message)
      const token = Symbol('draft-send')
      pending.current.set(key, { token, snapshot: takesDraft ? snapshot : null, commandId: input.commandId })
      sendsOut.add(input.commandId)
      // Kept before it goes, and written now, not after the store's write
      // delay: a reload once it has left finds the send, and not a draft.
      store.getState().putSend(chat, agentId, pendingRecord(input))
      if (takesDraft) {
        update(empty())
        flushDraft()
      }
      store.flushDrafts()
      return token
    },
    [key, initial, update, flushDraft, store, chat, agentId],
  )
  const finishDraftSend = useCallback(
    (token: symbol | null, succeeded: boolean) => {
      const attempt = pending.current.get(key)
      if (!token || attempt?.token !== token) return
      pending.current.delete(key)
      sendsOut.delete(attempt.commandId)
      // Answered: the send is let go of. A failed one comes back below, as a draft.
      if (store.getState().readSend(chat, agentId)?.commandId === attempt.commandId)
        store.getState().putSend(chat, agentId, null)
      const active = activeKeys.current.has(key)
      if (succeeded) {
        if (active) flushDraft()
        store.flushDrafts()
        return
      }
      // A send that took no draft is put back by its caller.
      if (!attempt.snapshot) {
        store.flushDrafts()
        return
      }
      // Failed: the draft comes back, unless a newer one was begun meanwhile
      // (the failed text stays on the error's Retry).
      if (!active) {
        if (isEmpty(store.getState().read(chat, agentId))) {
          store.getState().put(chat, agentId, attempt.snapshot)
          store.flushDrafts()
        }
        return
      }
      if (!isEmpty(values.current.get(key) ?? empty())) {
        store.flushDrafts()
        return
      }
      update(attempt.snapshot)
      flushDraft()
      store.flushDrafts()
    },
    [key, update, flushDraft, store, chat, agentId],
  )
  /**
   * Settle the send found when the chat opened, once its log is read: one the
   * log shows is let go of; one it does not is put back in the composer,
   * ahead of anything typed since, and answered with what it carried, for the
   * view to say so and give back its pictures. Its command id stays, for a
   * send of the same words (`commandIdFor`).
   */
  const settlePendingSend = useCallback(
    (landed: boolean): PendingComposerSend | null => {
      const send = pendingSend
      if (!send) return null
      setSettledSends((current) => new Set(current).add(send.commandId))
      const state = store.getState()
      // A newer send from this page holds the record now; it is that send's.
      const stored = state.readSend(chat, agentId)
      const recordIsThis = stored?.commandId === send.commandId
      if (landed) {
        if (recordIsThis) state.putSend(chat, agentId, null)
        store.flushDrafts()
        return null
      }
      const current = values.current.get(key) ?? initial
      update(
        isEmpty(current)
          ? { text: send.text, skillIds: send.skillIds, mentions: send.mentions, files: send.files }
          : {
              text: restoreRefusedText(current.text, send.text),
              skillIds: [...new Set([...send.skillIds, ...current.skillIds])],
              mentions: [...send.mentions, ...current.mentions],
              files: [...new Set([...send.files, ...current.files])],
            },
      )
      flushDraft()
      if (recordIsThis) state.putSend(chat, agentId, { ...send, attachments: [], restored: true })
      store.flushDrafts()
      return send
    },
    [pendingSend, store, chat, agentId, key, initial, update, flushDraft],
  )
  /**
   * The command id a send of `message` goes under: a send given back keeps
   * its own for the same words, so Studio answers a copy that landed late
   * from its receipt instead of running it again. Otherwise a new one.
   */
  const commandIdFor = useCallback(
    (message: string): string => {
      const given = store.getState().readSend(chat, agentId)
      if (given?.restored && given.text === trimMessageText(message)) return given.commandId
      return crypto.randomUUID()
    },
    [store, chat, agentId],
  )
  const clearDraft = useCallback(() => {
    pending.current.delete(key)
    update(empty())
    flushDraft()
  }, [key, update, flushDraft])
  /**
   * Keep the turns that wait in this chat's queue, in order (none lets go of
   * them), written to storage at once: the queue is the view's, and a reload
   * or a quit would take it with the view.
   */
  const keepQueued = useCallback(
    (turns: ReadonlyArray<Omit<QueuedTurn, 'id'>>) => {
      // One allowance for the pictures of them all: they share storage with every draft.
      let left = MAX_PENDING_PICTURE_CHARS
      store.getState().putQueued(
        chat,
        agentId,
        turns.map((turn) => {
          const kept = keptPictures(turn.attachments, left)
          for (const picture of kept.attachments) left -= picture.dataBase64.length
          return { text: turn.text, ...turn.metadata, ...kept, at: Date.now() }
        }),
      )
    },
    [store, chat, agentId],
  )
  /** Take the turns that a view of this chat left in its queue when it closed, in order, and let go of them. */
  const takeQueued = useCallback((): QueuedComposerTurn[] => {
    const found = store.getState().readQueued(chat, agentId)
    if (found.length) store.getState().putQueued(chat, agentId, [])
    return found
  }, [store, chat, agentId])
  /** Take what goes back to this chat's queue (`putBackInQueue`) while a view has it open. Answers how to stop. */
  const takeIntoQueue = useCallback(
    (take: (turn: QueuedTurn) => void) => {
      openQueues.set(key, take)
      return () => {
        if (openQueues.get(key) === take) openQueues.delete(key)
      }
    },
    [key],
  )
  /**
   * Put a message that its server refused back in this chat's queue. The view
   * that sent it may have closed since: the one that has the chat open now
   * takes it, and with none it is kept in storage for the next one.
   */
  const putBackInQueue = useCallback(
    (turn: QueuedTurn) => {
      const open = openQueues.get(key)
      if (open) return open(turn)
      const waiting = store.getState().readQueued(chat, agentId)
      const used = waiting
        .flatMap((kept) => kept.attachments)
        .reduce((sum, picture) => sum + picture.dataBase64.length, 0)
      const kept = keptPictures(turn.attachments, MAX_PENDING_PICTURE_CHARS - used)
      store
        .getState()
        .putQueued(chat, agentId, [...waiting, { text: turn.text, ...turn.metadata, ...kept, at: Date.now() }])
    },
    [store, key, chat, agentId],
  )
  return {
    keepQueued,
    takeIntoQueue,
    putBackInQueue,
    takeQueued,
    draft: current.text,
    setDraft,
    draftMetadata: { skillIds: current.skillIds, mentions: current.mentions, files: current.files },
    setDraftMetadata,
    flushDraft,
    persistenceError,
    beginDraftSend,
    finishDraftSend,
    clearDraft,
    pendingSend,
    settlePendingSend,
    commandIdFor,
  }
}

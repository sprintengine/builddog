import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { randomId } from '../../../../../../shared/random-id'
import { copy } from '../../../../../../shared/copy'
import { clientPlatform, clientSupports } from '../../../../clientCapabilities'
import { showToast } from '../../../../store/toastStore'
import { publishDiagnosticSync } from '../../../../utils/diagnostics'
import type { ChatSpeechSource } from '../chatServices'
import type { ConversationTransport } from '../conversationTransport'
import { composerDraftStore } from '../draftStore'
import { useDictationReach } from './dictationReach'
import { DICTATION_HOLD_MS, readShortcutPress, watchDictationKeys, whenChordLetGo } from './dictationPress'
import {
  createDictationSession,
  type DictationComposer,
  type DictationMicrophoneError,
  type DictationReporter,
  type DictationSession,
  type DictationSnapshot,
} from './dictationSession'

// Dictation in a composer: the session that records and inserts
// (`dictationSession.ts`), held for the draft rather than for the view that
// draws it, the BuildDog that it transcribes on (`dictationReach.ts`), and
// what it tells the person. Two composers use it: a chat's, whose draft is the
// chat's, and New chat's, whose draft is the window's New chat draft
// (`agentComposer/newChatDraft.ts`).
//
// While the composer is drawn, the session writes into its draft, through the
// composer's own draft hook, and sends through the composer's own Send. Once
// the view is gone it writes into the stored draft (`DictationHome`) and sends
// nothing: text that came back after the composer was closed waits there for
// when it is opened again.

/**
 * What a send that waited for the text does once the text is in. New chat
 * uses two of them: `send` starts the chat, and `sendAndNew` starts it and
 * stays on a fresh New chat.
 */
export type DictationSendAction = 'send' | 'queue' | 'now' | 'sendAndNew'

/**
 * Where a composer's dictation is kept while no view draws the composer: the
 * draft that it belongs to, and that draft as it is stored.
 */
export type DictationHome = {
  /** Names the draft. One session is kept for each, across the views that draw it. */
  key: string
  read(): string
  write(text: string): void
}

/** A chat's stored draft (`draftStore.ts`), or null for a chat with no address yet, which keeps nothing. */
export function chatDictationHome(address: string | null, agentId: string): DictationHome | null {
  if (address === null) return null
  return {
    key: `chat\u0000${address}\u0000${agentId}`,
    read: () => composerDraftStore().getState().read(address, agentId).text,
    write: (text) => {
      const drafts = composerDraftStore().getState()
      drafts.put(address, agentId, { ...drafts.read(address, agentId), text })
      composerDraftStore().flushDrafts()
    },
  }
}

const words = copy.panels.agentChat.dictation

/** Where the person turns the microphone back on, in the words of their system. */
function microphoneAllowHint(): string {
  if (!clientSupports('app-menu')) return words.allowInTheBrowser
  const platform = clientPlatform()
  if (platform === 'darwin') return words.allowOnMac
  if (platform === 'win32') return words.allowOnWindows
  return words.allowOnLinux
}

const reporter: DictationReporter = {
  microphone(error: DictationMicrophoneError) {
    if (error.failure === 'refused')
      return void showToast({ tone: 'warn', title: words.theMicrophoneIsOff, description: microphoneAllowHint() })
    if (error.failure === 'missing')
      return void showToast({ tone: 'warn', title: words.noMicrophoneWasFound, description: words.connectAMicrophone })
    showToast({
      tone: 'warn',
      title: words.theMicrophoneDidNotStart,
      description: words.somethingElseMayBeUsingIt,
      ...(error.message ? { detail: error.message } : {}),
    })
  },
  unavailable(message) {
    showToast({
      tone: 'warn',
      title: words.dictationHasNoSpeechProvider,
      description: message ?? words.installOrChoose,
    })
  },
  failed(message) {
    showToast({
      tone: 'error',
      title: words.theRecordingDidNotComeToText,
      description: words.theRecordingIsKept,
      detail: message,
    })
  },
  // The text went in all the same, and nobody can do anything about the polish
  // from here, so it is a line in the log rather than a toast.
  polishFailed(message) {
    publishDiagnosticSync({ level: 'info', source: 'workspace', title: words.dictatedTextWentInWithoutPolish, message })
  },
}

type Entry = {
  session: DictationSession<DictationSendAction>
  /** The view that draws the chat's composer, while one does. */
  attached: DictationComposer<DictationSendAction> | null
  /** Where its recordings are turned into text now. */
  source: ChatSpeechSource | null
}

const entries = new Map<string, Entry>()

/** The stored draft, as dictation writes into it while no view draws the composer. */
function storedComposer(home: DictationHome | null): DictationComposer<DictationSendAction> {
  return {
    drawn: false,
    read: () => home?.read() ?? '',
    caret: () => home?.read().length ?? 0,
    write: (text) => home?.write(text),
    send: () => undefined,
  }
}

function createEntry(home: DictationHome | null): Entry {
  const entry: Entry = {
    attached: null,
    source: null,
    session: createDictationSession<DictationSendAction>({
      record: async (events) => (await import('./dictationRecorder')).startDictationRecording(events),
      composer: () => entry.attached ?? storedComposer(home),
      speech: () => entry.source,
      report: reporter,
      commandId: () => randomId(),
    }),
  }
  return entry
}

/** The draft's dictation, kept for the draft across the views that draw it. */
function entryFor(home: DictationHome | null): Entry {
  // A draft that is stored nowhere keeps nothing to come back to.
  if (home === null) return createEntry(null)
  const known = entries.get(home.key)
  if (known) return known
  const made = createEntry(home)
  entries.set(home.key, made)
  // An entry at rest is let go of once no view draws its composer.
  made.session.subscribe(() => {
    if (made.attached === null && made.session.getSnapshot().phase === 'idle') entries.delete(home.key)
  })
  return made
}

export type DictationBinding = {
  /** Where the recordings go and what that BuildDog says; null shows no microphone. */
  reach: ReturnType<typeof useDictationReach>
  snapshot: DictationSnapshot
  session: DictationSession<DictationSendAction>
  /** The microphone pressed. */
  press(): void
  /** The shortcut pressed: a short press toggles, a held one records until it is let go. */
  pressFromShortcut(): void
  /** Esc: throw a recording away. Whether there was one. */
  discard(): boolean
  /** The person pressed Send: true sends now, false lets dictation send once its text is in. */
  requestSend(action: DictationSendAction): boolean
}

export function useDictation(input: {
  /** Where the dictation is kept while no view draws the composer (`chatDictationHome`), or null for nowhere. */
  home: DictationHome | null
  /** The chat's transport, or for New chat the transport of the BuildDog where the chat will be created. */
  transport: ConversationTransport
  /** Why this page cannot record, or null (`dictationUnsupportedReason`). */
  unsupported: string | null
  draft: string
  setDraft(text: string): void
  /** Where the caret is in the composer. */
  caret(): number
  /** Whether the keyboard is in the composer, where the caret follows the text put in. */
  composerFocused(): boolean
  /** Put the caret here once the draft that was just set is drawn. */
  placeCaret(caret: number): void
  /** Send as the person asked, with the draft as it is drawn now. */
  send(action: DictationSendAction): void
  /** The person left the composer, and its view stays drawn out of sight (a project's thread, `KEPT_THREADS`). */
  left?: boolean
}): DictationBinding {
  const reach = useDictationReach(input.transport, input.unsupported)
  // The home is named by its key: a view that hands a new object for the same draft keeps its session.
  const homeKey = input.home?.key ?? null
  const homeRef = useRef(input.home)
  homeRef.current = input.home
  const entry = useMemo(() => entryFor(homeKey === null ? null : homeRef.current), [homeKey])
  const { session } = entry
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
  entry.source = reach?.source ?? null

  // The latest of what the view gave, read when the session calls back.
  const latest = useRef(input)
  latest.current = input
  const draftRef = useRef(input.draft)
  draftRef.current = input.draft
  const pendingSend = useRef<DictationSendAction | null>(null)

  useEffect(() => {
    watchDictationKeys()
    entry.attached = {
      // One that was left takes its text, and sends nothing until the person is back.
      get drawn() {
        return !latest.current.left
      },
      read: () => draftRef.current,
      caret: () => latest.current.caret(),
      write: (text, caret) => {
        const before = draftRef.current
        const grew = text.length - before.length
        const start = caret - grew
        const focused = latest.current.composerFocused()
        const at = latest.current.caret()
        draftRef.current = text
        latest.current.setDraft(text)
        // The caret where the person was: after the text when it was where
        // the text went, and moved along with the words when it was after it.
        if (focused) latest.current.placeCaret(at < start ? at : at === start ? caret : at + grew)
      },
      send: (action) => {
        pendingSend.current = action
      },
    }
    return () => {
      entry.attached = null
      pendingSend.current = null
      // Nobody sees a microphone that is open with its view gone: the
      // recording stops, and its text goes to the stored draft.
      session.stop()
      if (session.getSnapshot().phase === 'idle' && homeKey !== null) entries.delete(homeKey)
    }
    // The entry names the draft; the rest is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry])

  // A composer that was left stops its recording as one that is gone does. It
  // holds the draft itself, so the text goes in through it.
  const left = input.left === true
  useEffect(() => {
    if (!left) return
    pendingSend.current = null
    session.stop()
  }, [left, session])

  // Each change to the draft moves the place that the text goes to.
  useEffect(() => {
    session.observe(input.draft)
    const action = pendingSend.current
    if (action === null) return
    pendingSend.current = null
    latest.current.send(action)
  }, [session, input.draft])

  // A microphone that went away (its provider removed) takes a recording with it.
  useEffect(() => {
    if (reach === null && (snapshot.phase === 'recording' || snapshot.phase === 'starting')) session.discard()
  }, [reach, snapshot.phase, session])

  const pressFromShortcut = useCallback(() => {
    if (!entry.source && session.getSnapshot().phase === 'idle') return
    // Read once every keydown listener has seen the key.
    setTimeout(() => {
      const held = readShortcutPress()
      if (held.repeat) return
      const startsNow = session.getSnapshot().phase === 'idle'
      session.press()
      if (!startsNow || held.codes.size === 0) return
      const pressedAt = performance.now()
      whenChordLetGo(held.codes, () => {
        if (performance.now() - pressedAt >= DICTATION_HOLD_MS) session.stop()
      })
    }, 0)
  }, [entry, session])
  const { press, discard, requestSend } = session
  return { reach, snapshot, session, press, pressFromShortcut, discard, requestSend }
}

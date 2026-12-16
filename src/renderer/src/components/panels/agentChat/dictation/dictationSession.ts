import type { ChatSpeechSource } from '../chatServices'
import { dictationContext, insertDictatedText, mapOffsetThroughEdit } from './dictationText'

// One chat's dictation: the recording, where its text goes, and a send that
// waits for it.
//
// Pressing the microphone (or its shortcut) starts a recording; pressing it
// again stops it and turns it into text on a BuildDog (`ChatSpeechSource`).
// The text goes where the caret was when the recording started, carried
// through whatever the person typed, pasted or deleted meanwhile (`observe`).
//
// A send pressed while recording or while the text is on its way waits: the
// recording stops, the text goes in, and then the message goes. A recording
// that comes to no text, fails or is discarded sends nothing.
//
// A recording that failed is kept, and so is its upload on the server, which
// lets go of a recording only once it came to text. The next press tries it
// again under a new command id, without recording again; one whose upload has
// gone (it expired, or the server is another one now) is sent up again first.
//
// The session outlives the chat's view. A recording is stopped when its view
// goes, so a microphone is never open where nobody can see it, and its text
// lands in the chat's stored draft (`composer` answers the stored draft then).

/** The longest recording: the button stops by itself at ten minutes. */
export const DICTATION_MAX_MS = 10 * 60_000

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'failed'

export type DictationSnapshot = {
  phase: DictationPhase
  /** When the recording started, while it records. */
  startedAt: number | null
  /** How long the recording that is being turned into text, or that failed, is. */
  durationMs: number | null
  /** A send waits for the text. */
  sendWaiting: boolean
}

/** A finished recording: the WAV file that dictation sends, and how long it is. */
export type DictationTake = { wav: Uint8Array; durationMs: number }

/** A recording in progress. */
export type DictationRecording = {
  /** Stop, and answer the recording; null when it held nothing worth sending (an accidental tap). */
  stop(): Promise<DictationTake | null>
  /** Stop and throw the recording away. */
  cancel(): void
}

/** Why the microphone did not open. */
export type DictationMicrophoneFailure = 'refused' | 'missing' | 'busy' | 'failed'

export class DictationMicrophoneError extends Error {
  constructor(
    readonly failure: DictationMicrophoneFailure,
    message: string,
  ) {
    super(message)
    this.name = 'DictationMicrophoneError'
  }
}

/** The draft that dictation writes into: the drawn composer's, or the chat's stored draft. */
export type DictationComposer<S> = {
  /** Whether the composer is drawn: only a drawn one sends. */
  drawn: boolean
  read(): string
  /** Where the caret is, for a recording that starts now. */
  caret(): number
  write(text: string, caret: number): void
  /** Send the draft as the person asked to, once the text written last is in it. */
  send(action: S): void
}

export type DictationReporter = {
  microphone(error: DictationMicrophoneError): void
  /** The server has no provider to use; `message` is its words, when it said any. */
  unavailable(message: string | null): void
  failed(message: string): void
  /** The text came without polish; the server's sentence says why. */
  polishFailed(message: string): void
}

export type DictationSessionOptions<S> = {
  record(events: { onLevel(level: number): void }): Promise<DictationRecording>
  composer(): DictationComposer<S>
  /** Where the recording is turned into text now, or null where nowhere is. */
  speech(): ChatSpeechSource | null
  report: DictationReporter
  commandId(): string
  now?: () => number
  maxMs?: number
}

export type DictationSession<S> = {
  getSnapshot(): DictationSnapshot
  subscribe(listener: () => void): () => void
  /** The voice's level, 0 to 1, while it records. */
  onLevel(listener: (level: number) => void): () => void
  /** Start a recording; stop one and turn it into text; or try a failed one again. */
  press(): void
  /** Stop a recording and turn it into text (a held shortcut let go); nothing otherwise. */
  stop(): void
  /** Throw a recording away, or one that failed. Whether there was one. */
  discard(): boolean
  /**
   * The person pressed Send. True: send now, dictation has nothing in hand.
   * False: dictation sends with `action` once the text is in the draft.
   */
  requestSend(action: S): boolean
  /** The draft is now `text`. */
  observe(text: string): void
}

const IDLE: DictationSnapshot = { phase: 'idle', startedAt: null, durationMs: null, sendWaiting: false }

/** Whether an answer says that the upload it named is not there to spend. */
const uploadGone = (code: string) => code === 'not_found' || code === 'invalid_params'

export function createDictationSession<S>(options: DictationSessionOptions<S>): DictationSession<S> {
  const now = options.now ?? Date.now
  const maxMs = options.maxMs ?? DICTATION_MAX_MS
  const listeners = new Set<() => void>()
  const levelListeners = new Set<(level: number) => void>()
  let snapshot: DictationSnapshot = IDLE
  // Where the text goes: a place in the draft as the session last saw it.
  let anchor: { text: string; offset: number } | null = null
  let recording: DictationRecording | null = null
  let stopWhenStarted = false
  let cancelWhenStarted = false
  let capTimer: ReturnType<typeof setTimeout> | null = null
  let kept: { take: DictationTake; uploadId: string | null; source: ChatSpeechSource | null } | null = null
  let sendAction: { action: S } | null = null
  // Each run of the work below; one that a discard or a new run replaced lets go.
  let run = 0

  const set = (next: Partial<DictationSnapshot>) => {
    snapshot = { ...snapshot, ...next }
    for (const listener of [...listeners]) listener()
  }
  const level = (value: number) => {
    for (const listener of [...levelListeners]) listener(value)
  }
  const clearCap = () => {
    if (capTimer !== null) clearTimeout(capTimer)
    capTimer = null
  }
  const reset = () => {
    clearCap()
    anchor = null
    sendAction = null
    stopWhenStarted = false
    cancelWhenStarted = false
    level(0)
    set(IDLE)
  }

  function start(): void {
    const composer = options.composer()
    const text = composer.read()
    anchor = { text, offset: Math.max(0, Math.min(composer.caret(), text.length)) }
    stopWhenStarted = false
    cancelWhenStarted = false
    const mine = ++run
    set({ phase: 'starting', startedAt: null, durationMs: null, sendWaiting: false })
    options.record({ onLevel: (value) => mine === run && level(value) }).then(
      (opened) => {
        if (mine !== run || cancelWhenStarted) {
          opened.cancel()
          if (mine === run) reset()
          return
        }
        recording = opened
        set({ phase: 'recording', startedAt: now() })
        capTimer = setTimeout(() => {
          capTimer = null
          finish()
        }, maxMs)
        if (stopWhenStarted) finish()
      },
      (error: unknown) => {
        if (mine !== run) return
        reset()
        options.report.microphone(
          error instanceof DictationMicrophoneError
            ? error
            : new DictationMicrophoneError('failed', error instanceof Error ? error.message : String(error)),
        )
      },
    )
  }

  /** Stop the recording and turn it into text. */
  function finish(): void {
    const opened = recording
    if (!opened) return
    recording = null
    clearCap()
    level(0)
    const mine = ++run
    const startedAt = snapshot.startedAt
    set({ phase: 'transcribing', startedAt: null, durationMs: startedAt === null ? null : now() - startedAt })
    opened.stop().then(
      (take) => {
        if (mine !== run) return
        if (!take) return reset()
        kept = { take, uploadId: null, source: null }
        set({ durationMs: take.durationMs })
        void transcribe(mine)
      },
      (error: unknown) => {
        if (mine !== run) return
        reset()
        options.report.failed(error instanceof Error ? error.message : String(error))
      },
    )
  }

  function fail(report: () => void): void {
    sendAction = null
    set({ phase: 'failed', sendWaiting: false })
    report()
  }

  async function transcribe(mine: number): Promise<void> {
    const held = kept
    if (!held) return reset()
    set({ phase: 'transcribing', durationMs: held.take.durationMs })
    const source = options.speech()
    if (!source) return fail(() => options.report.unavailable(null))
    if (held.source !== source) {
      held.uploadId = null
      held.source = source
    }
    try {
      let fresh = false
      if (held.uploadId === null) {
        held.uploadId = await source.stage(held.take.wav)
        fresh = true
      }
      if (mine !== run) return
      const current = options.composer().read()
      const offset = anchor ? mapOffsetThroughEdit(anchor.text, current, anchor.offset) : current.length
      const context = dictationContext(current, offset)
      let answer = await source.transcribe({ commandId: options.commandId(), uploadId: held.uploadId, context })
      if (mine !== run) return
      if (!answer.ok && !fresh && uploadGone(answer.code)) {
        held.uploadId = await source.stage(held.take.wav)
        if (mine !== run) return
        answer = await source.transcribe({ commandId: options.commandId(), uploadId: held.uploadId, context })
        if (mine !== run) return
      }
      if (!answer.ok) {
        const { code, message } = answer
        return fail(() =>
          code === 'speech_unavailable' ? options.report.unavailable(message) : options.report.failed(message),
        )
      }
      kept = null
      if (answer.result.polishFailed) options.report.polishFailed(answer.result.polishFailed)
      deliver(answer.result.text)
    } catch (error) {
      if (mine !== run) return
      fail(() => options.report.failed(error instanceof Error ? error.message : String(error)))
    }
  }

  /** Put the text in the draft, then send when a send waits for it. */
  function deliver(text: string): void {
    const composer = options.composer()
    const current = composer.read()
    const offset = anchor ? mapOffsetThroughEdit(anchor.text, current, anchor.offset) : current.length
    const next = insertDictatedText(current, offset, text)
    const waiting = sendAction
    reset()
    if (!next.inserted) return
    composer.write(next.text, next.caret)
    if (waiting && composer.drawn) composer.send(waiting.action)
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onLevel(listener) {
      levelListeners.add(listener)
      return () => levelListeners.delete(listener)
    },
    press() {
      switch (snapshot.phase) {
        case 'idle':
          return start()
        case 'starting':
          stopWhenStarted = true
          return
        case 'recording':
          return finish()
        case 'failed':
          return void transcribe(++run)
        case 'transcribing':
          return
      }
    },
    stop() {
      if (snapshot.phase === 'starting') stopWhenStarted = true
      else if (snapshot.phase === 'recording') finish()
    },
    discard() {
      switch (snapshot.phase) {
        case 'starting':
          cancelWhenStarted = true
          run += 1
          reset()
          return true
        case 'recording': {
          const opened = recording
          recording = null
          run += 1
          opened?.cancel()
          reset()
          return true
        }
        case 'failed': {
          const held = kept
          kept = null
          run += 1
          if (held?.source && held.uploadId) void held.source.discard(held.uploadId).catch(() => undefined)
          reset()
          return true
        }
        default:
          return false
      }
    },
    requestSend(action) {
      switch (snapshot.phase) {
        case 'starting':
        case 'recording':
          sendAction = { action }
          set({ sendWaiting: true })
          if (snapshot.phase === 'recording') finish()
          else stopWhenStarted = true
          return false
        case 'transcribing':
          sendAction = { action }
          set({ sendWaiting: true })
          return false
        default:
          return true
      }
    },
    observe(text) {
      if (!anchor || anchor.text === text) return
      anchor = { text, offset: mapOffsetThroughEdit(anchor.text, text, anchor.offset) }
    },
  }
}

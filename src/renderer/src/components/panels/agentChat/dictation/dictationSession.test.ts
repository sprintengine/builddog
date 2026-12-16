import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { ChatSpeechAnswer, ChatSpeechSource } from '../chatServices'
import {
  DictationMicrophoneError,
  createDictationSession,
  type DictationComposer,
  type DictationRecording,
  type DictationTake,
} from './dictationSession'

// The session with everything around it stood in for: a microphone that opens
// when told, a composer that is a string and a caret, and a speech server that
// answers what each test says.

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const TAKE: DictationTake = { wav: new Uint8Array([1, 2, 3]), durationMs: 4_000 }
const flush = async () => {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

function harness(answers: Array<ChatSpeechAnswer | Error> = []) {
  const draft = { text: '', caret: 0, drawn: true }
  const sent: string[] = []
  const sentDrafts: string[] = []
  const reports: string[] = []
  const microphone: { opened: Deferred<DictationRecording>; take: DictationTake | null; cancelled: boolean } = {
    opened: deferred(),
    take: TAKE,
    cancelled: false,
  }
  const staged: Uint8Array[] = []
  const transcribed: Array<{ commandId: string; uploadId: string; before?: string; after?: string }> = []
  const discarded: string[] = []
  let uploads = 0
  const source: ChatSpeechSource = {
    status: async () => ({ providers: [], selected: null, polish: { available: false, enabled: false } }),
    stage: async (wav) => {
      staged.push(wav)
      uploads += 1
      return `upload-${uploads}`
    },
    transcribe: async (input) => {
      transcribed.push({
        commandId: input.commandId,
        uploadId: input.uploadId,
        ...(input.context?.before === undefined ? {} : { before: input.context.before }),
        ...(input.context?.after === undefined ? {} : { after: input.context.after }),
      })
      const answer = answers.shift() ?? {
        ok: true,
        result: { text: 'spoken', raw: 'spoken', polished: false, provider: 'p' },
      }
      if (answer instanceof Error) throw answer
      return answer
    },
    discard: async (uploadId) => {
      discarded.push(uploadId)
    },
  }
  let speech: ChatSpeechSource | null = source
  const composer = (): DictationComposer<string> => ({
    drawn: draft.drawn,
    read: () => draft.text,
    caret: () => draft.caret,
    write: (text, caret) => {
      draft.text = text
      draft.caret = caret
    },
    send: (action) => {
      sent.push(action)
      sentDrafts.push(draft.text)
    },
  })
  let commands = 0
  const session = createDictationSession<string>({
    record: () => microphone.opened.promise,
    composer,
    speech: () => speech,
    report: {
      microphone: (error) => reports.push(`microphone:${error.failure}`),
      unavailable: (message) => reports.push(`unavailable:${message ?? ''}`),
      failed: (message) => reports.push(`failed:${message}`),
      polishFailed: (message) => reports.push(`polish:${message}`),
    },
    commandId: () => `command-${++commands}`,
    now: () => Date.now(),
  })
  const open = async () => {
    microphone.opened.resolve({
      stop: async () => microphone.take,
      cancel: () => {
        microphone.cancelled = true
      },
    })
    await flush()
  }
  /** The person types: the composer's text changes, and the session is told. */
  const type = (text: string) => {
    draft.text = text
    session.observe(text)
  }
  return {
    session,
    draft,
    sent,
    sentDrafts,
    reports,
    microphone,
    staged,
    transcribed,
    discarded,
    open,
    type,
    setSpeech: (next: ChatSpeechSource | null) => {
      speech = next
    },
    source,
  }
}

const ok = (text: string, extra: Partial<{ polishFailed: string }> = {}): ChatSpeechAnswer => ({
  ok: true,
  result: { text, raw: text, polished: false, provider: 'local.speech/fake', ...extra },
})
const refused = (code: string, message: string): ChatSpeechAnswer => ({ ok: false, code, message })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('recording and inserting', () => {
  test('a press records, the next stops, and the text goes where the caret was', async () => {
    const h = harness([ok('the flaky')])
    h.draft.text = 'fix test'
    h.draft.caret = 4
    h.session.press()
    expect(h.session.getSnapshot().phase).toBe('starting')
    await h.open()
    expect(h.session.getSnapshot().phase).toBe('recording')
    h.session.press()
    expect(h.session.getSnapshot().phase).toBe('transcribing')
    await flush()
    expect(h.draft.text).toBe('fix the flaky test')
    expect(h.session.getSnapshot().phase).toBe('idle')
    expect(h.transcribed[0]).toEqual({ commandId: 'command-1', uploadId: 'upload-1', before: 'fix ', after: 'test' })
  })

  test('what the person types meanwhile survives, and the text goes where they started speaking', async () => {
    const h = harness([ok('flaky')])
    h.draft.text = 'fix the bug'
    h.draft.caret = 8
    h.session.press()
    await h.open()
    h.type('fix the bug in @src/app.ts')
    h.session.press()
    h.type('Now fix the bug in @src/app.ts')
    await flush()
    expect(h.draft.text).toBe('Now fix the flaky bug in @src/app.ts')
  })

  test('a recording that holds nothing worth sending goes back to rest without asking the server', async () => {
    const h = harness()
    h.microphone.take = null
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.session.getSnapshot().phase).toBe('idle')
    expect(h.staged).toHaveLength(0)
  })

  test('the recording stops by itself at the cap', async () => {
    const h = harness([ok('a long thought')])
    h.session.press()
    await h.open()
    vi.advanceTimersByTime(10 * 60_000)
    await flush()
    expect(h.draft.text).toBe('a long thought')
  })

  test('a press while the microphone opens stops the recording once it is open', async () => {
    const h = harness([ok('quick')])
    h.session.press()
    h.session.stop()
    await h.open()
    await flush()
    expect(h.draft.text).toBe('quick')
  })

  test('the microphone refused is said, and nothing is left recording', async () => {
    const h = harness()
    h.session.press()
    h.microphone.opened.reject(new DictationMicrophoneError('refused', 'Permission denied'))
    await flush()
    expect(h.reports).toEqual(['microphone:refused'])
    expect(h.session.getSnapshot().phase).toBe('idle')
  })
})

describe('Esc', () => {
  test('discards a recording without transcribing it', async () => {
    const h = harness()
    h.session.press()
    await h.open()
    expect(h.session.discard()).toBe(true)
    await flush()
    expect(h.microphone.cancelled).toBe(true)
    expect(h.staged).toHaveLength(0)
    expect(h.session.getSnapshot().phase).toBe('idle')
  })

  test('discards a microphone that is still opening, once it opens', async () => {
    const h = harness()
    h.session.press()
    expect(h.session.discard()).toBe(true)
    await h.open()
    expect(h.microphone.cancelled).toBe(true)
    expect(h.session.getSnapshot().phase).toBe('idle')
  })

  test('has nothing to discard at rest', () => {
    expect(harness().session.discard()).toBe(false)
  })
})

describe('sending while recording', () => {
  test('Send stops the recording, waits for the text, inserts it and then sends', async () => {
    const h = harness([ok('and ship it')])
    h.draft.text = 'Fix the bug'
    h.draft.caret = 11
    h.session.press()
    await h.open()
    expect(h.session.requestSend('send')).toBe(false)
    expect(h.session.getSnapshot()).toMatchObject({ phase: 'transcribing', sendWaiting: true })
    await flush()
    expect(h.sentDrafts).toEqual(['Fix the bug and ship it'])
    expect(h.sent).toEqual(['send'])
  })

  test('Send while the text is on its way waits for it too', async () => {
    const h = harness([ok('done')])
    h.session.press()
    await h.open()
    h.session.press()
    expect(h.session.requestSend('queue')).toBe(false)
    await flush()
    expect(h.sent).toEqual(['queue'])
  })

  test('Send at rest sends now', () => {
    expect(harness().session.requestSend('send')).toBe(true)
  })

  test('a recording that comes to no text sends nothing', async () => {
    const h = harness([ok('   ')])
    h.session.press()
    await h.open()
    h.session.requestSend('send')
    await flush()
    expect(h.sent).toEqual([])
  })

  test('a recording that holds nothing sends nothing', async () => {
    const h = harness()
    h.microphone.take = null
    h.session.press()
    await h.open()
    h.session.requestSend('send')
    await flush()
    expect(h.sent).toEqual([])
  })

  test('a recording that fails sends nothing', async () => {
    const h = harness([refused('speech_failed', 'The speech server is down.')])
    h.session.press()
    await h.open()
    h.session.requestSend('send')
    await flush()
    expect(h.sent).toEqual([])
    expect(h.session.getSnapshot()).toMatchObject({ phase: 'failed', sendWaiting: false })
  })

  test('a recording discarded sends nothing', async () => {
    const h = harness([ok('never')])
    h.session.press()
    h.session.requestSend('send')
    h.session.discard()
    await h.open()
    await flush()
    expect(h.sent).toEqual([])
    expect(h.draft.text).toBe('')
  })

  test('a composer that is no longer drawn keeps the text in its draft and sends nothing', async () => {
    const h = harness([ok('kept for later')])
    h.draft.text = 'draft'
    h.draft.caret = 5
    h.session.press()
    await h.open()
    h.session.requestSend('send')
    h.draft.drawn = false
    await flush()
    expect(h.draft.text).toBe('draft kept for later')
    expect(h.sent).toEqual([])
  })
})

describe('failures', () => {
  test('a failed transcription keeps the recording, and the next press tries again without sending it up again', async () => {
    const h = harness([refused('speech_failed', 'The speech server is down.'), ok('second time')])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.reports).toEqual(['failed:The speech server is down.'])
    expect(h.session.getSnapshot()).toMatchObject({ phase: 'failed', durationMs: 4_000 })
    h.session.press()
    await flush()
    expect(h.draft.text).toBe('second time')
    expect(h.staged).toHaveLength(1)
    expect(h.transcribed.map((call) => [call.commandId, call.uploadId])).toEqual([
      ['command-1', 'upload-1'],
      ['command-2', 'upload-1'],
    ])
  })

  test('an upload that has gone is sent up again before the retry', async () => {
    const h = harness([
      refused('speech_failed', 'Down.'),
      refused('not_found', 'That upload is gone.'),
      ok('third time'),
    ])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    h.session.press()
    await flush()
    expect(h.draft.text).toBe('third time')
    expect(h.staged).toHaveLength(2)
    expect(h.transcribed.map((call) => call.uploadId)).toEqual(['upload-1', 'upload-1', 'upload-2'])
  })

  test('no provider is said in a toast, and the recording is kept for when there is one', async () => {
    const h = harness([refused('speech_unavailable', 'Choose a speech provider in Settings.'), ok('now')])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.reports).toEqual(['unavailable:Choose a speech provider in Settings.'])
    expect(h.session.getSnapshot().phase).toBe('failed')
    h.session.press()
    await flush()
    expect(h.draft.text).toBe('now')
  })

  test('a connection that failed keeps the recording too', async () => {
    const h = harness([new Error('This window lost its connection.')])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.reports).toEqual(['failed:This window lost its connection.'])
    expect(h.session.getSnapshot().phase).toBe('failed')
  })

  test('Esc lets go of a recording that failed, and of its upload', async () => {
    const h = harness([refused('speech_failed', 'Down.')])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.session.discard()).toBe(true)
    await flush()
    expect(h.discarded).toEqual(['upload-1'])
    expect(h.session.getSnapshot().phase).toBe('idle')
  })

  test('a recording tried on another server is sent up there', async () => {
    const h = harness([refused('speech_failed', 'Down.')])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    const other: ChatSpeechSource = {
      ...h.source,
      stage: async () => 'elsewhere-1',
      transcribe: async () => ok('from the other one'),
    }
    h.setSpeech(other)
    h.session.press()
    await flush()
    expect(h.draft.text).toBe('from the other one')
  })

  test('text without polish goes in, and why is told to the log', async () => {
    const h = harness([ok('unpolished words', { polishFailed: 'The model is asleep.' })])
    h.session.press()
    await h.open()
    h.session.press()
    await flush()
    expect(h.draft.text).toBe('unpolished words')
    expect(h.reports).toEqual(['polish:The model is asleep.'])
  })
})

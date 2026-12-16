import type {
  StudioGrant,
  StudioHandlerOf,
  StudioSpeechMethod,
  StudioSpeechMethodMap,
  StudioSpeechTranscription,
} from '../../../packages/studio-protocol/src/public'
import type { ExtensionInvoker } from '../../main/module-host/extension-invocation'
import { copy } from '../../shared/copy'
import type { SpeechService } from '../speech/speech-service'

// The router's answers to `speech.*` (speech-service.ts decides them). The
// router has already held each method to its scope: the status to a client
// that reads the chats, and a transcription to one that drives them, as a
// send is. A transcription spends the recording that the asking client staged
// (`uploads.begin` with `purpose: 'audio'`) and is carried out once per
// command id, so a phone that loses its connection while a long recording is
// transcribed is answered with the same text when it asks again. A
// recording that did not come to text is kept, so the client can try it again
// under a new command id (once the person chose a provider, say) without
// sending it again; one that did is let go of.

type Asking = { grant: StudioGrant }

export type StudioSpeechHandlers<A extends Asking = Asking> = {
  readonly [M in StudioSpeechMethod]: StudioHandlerOf<StudioSpeechMethodMap[M], A>
}

type TranscribeCode = 'speech_unavailable' | 'speech_failed' | 'not_found' | 'invalid_params' | 'unavailable'
type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

export type StudioSpeechHandlerOptions<A extends Asking = Asking> = {
  /** Dictation on this Studio; without it every method is answered `unavailable`. */
  speech(): SpeechService | null
  /** Who the asking connection is to an extension, for the provider's worker to run as. */
  invokerOf(asking: A): ExtensionInvoker
  /**
   * The bytes of a recording that the asking connection staged, spent by the
   * command. Once it is answered, `settle(true)` lets go of them, and
   * `settle(false)` makes the recording one that may be spent again.
   */
  takeRecording(
    asking: A,
    uploadId: string,
    commandId: string,
  ):
    | { ok: true; bytes: Uint8Array; settle: (transcribed: boolean) => void }
    | { ok: false; error: { code: 'not_found' | 'invalid_params'; message: string } }
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R, C extends string>(
    method: StudioSpeechMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'unavailable'>>
}

const unserved = { ok: false, error: { code: 'unavailable', message: copy.server.speech.notServed } } as const

export function createStudioSpeechHandlers<A extends Asking>(
  options: StudioSpeechHandlerOptions<A>,
): StudioSpeechHandlers<A> {
  return {
    'speech.status': async () => {
      const speech = options.speech()
      return speech ? { ok: true, result: speech.status() } : unserved
    },
    'speech.transcribe': ({ commandId, uploadId, language, context }, asking) => {
      const speech = options.speech()
      if (!speech) return unserved
      return options.kept<StudioSpeechTranscription, TranscribeCode>(
        'speech.transcribe',
        asking,
        commandId,
        async () => {
          const taken = options.takeRecording(asking, uploadId, commandId)
          if (!taken.ok) return taken
          let transcribed = false
          try {
            const outcome = await speech.transcribe({
              audio: taken.bytes,
              ...(language === undefined ? {} : { language }),
              ...(context === undefined ? {} : { context }),
              invoker: options.invokerOf(asking),
              clientId: asking.grant.clientId,
            })
            transcribed = outcome.ok
            return outcome.ok
              ? { ok: true, result: outcome.result }
              : { ok: false, error: { code: outcome.code, message: outcome.message } }
          } finally {
            taken.settle(transcribed)
          }
        },
      )
    },
  }
}

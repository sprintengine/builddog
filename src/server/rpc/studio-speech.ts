import type { StudioSpeechMethodMap } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { SpeechService } from '../speech/speech-service'
import { extensionInvokerOfGrant } from './extension-invokers'
import {
  familyOf,
  ok,
  refuse,
  refused,
  type FamilyHandlers,
  type KeepAnswer,
  type TakeUpload,
} from './studio-rpc-answers'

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

export function createStudioSpeechHandlers(
  /** Dictation on this Studio; without it every method is answered `unavailable`. */
  speech: () => SpeechService | null | undefined,
  kept: KeepAnswer,
  takeUpload: TakeUpload,
): FamilyHandlers<StudioSpeechMethodMap> {
  const { read, change } = familyOf(speech, kept, () => refuse('unavailable', copy.server.speech.notServed))
  return {
    'speech.status': () => read('speech.status', (service) => service.status()),
    'speech.transcribe': ({ commandId, uploadId, language, context }, asking) =>
      change('speech.transcribe', asking, commandId, async (service) => {
        const taken = takeUpload(asking, uploadId, commandId, 'audio')
        if (!taken.ok) return taken
        let transcribed = false
        try {
          const done = await service.transcribe({
            audio: taken.bytes,
            ...(language === undefined ? {} : { language }),
            ...(context === undefined ? {} : { context }),
            // The provider's worker runs as the asking connection.
            invoker: extensionInvokerOfGrant(asking.grant, asking.context),
            clientId: asking.grant.clientId,
          })
          transcribed = done.ok
          return done.ok ? ok(done.result) : refused(done)
        } finally {
          taken.settle(transcribed)
        }
      }),
  }
}

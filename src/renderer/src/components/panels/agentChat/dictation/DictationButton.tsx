import { useEffect, useState, type JSX, type MouseEvent } from 'react'

import { copy } from '../../../../../../shared/copy'
import { ChatToolButton } from '../../../ui/ChatPill'
import { MicrophoneGlyph } from '../../../ui/ComposerGlyphs'
import { IconButton } from '../../../ui/Buttons'
import { Meter } from '../../../ui/Meter'
import { Tooltip } from '../../../ui/Tooltip'
import { WorkingMark } from '../../../ui/WorkingMark'
import { LiveElapsed, formatElapsedMs } from '../liveElapsed'
import { ThisComputersClock } from '../../../../studio/serverClock'
import type { DictationSession } from './dictationSession'
import type { DictationBinding, DictationSendAction } from './useDictation'

// The composer's microphone, beside the send. At rest it is the microphone
// alone. While it records it shows the voice's level and how long it has run;
// while the recording is turned into text it shows the working mark; and a
// recording that did not come to text leaves it in the warning colour with
// the recording's length, until a press tries it again or Esc throws it away.
// The button is the whole control: a press starts, stops or tries again.

const words = copy.panels.agentChat.dictation

// A click leaves the focus where it was, so that the person can keep typing in
// the message box while the recording runs. The keyboard still reaches the
// button with Tab.
const keepFocus = (event: MouseEvent) => event.preventDefault()

/** The voice's level as the compact meter, redrawn as the audio thread reports it. */
function VoiceLevel({ session }: { session: DictationSession<DictationSendAction> }): JSX.Element {
  const [level, setLevel] = useState(0)
  useEffect(() => session.onLevel(setLevel), [session])
  return <Meter compact value={Math.round(level * 100)} />
}

export function DictationButton({
  dictation,
  shortcut,
}: {
  dictation: DictationBinding
  /** The shortcut as it is written on this computer, or null where it has none. */
  shortcut: string | null
}): JSX.Element {
  const { snapshot, session } = dictation
  const sends = snapshot.sendWaiting ? ` ${words.theMessageGoesOnceTheTextIsIn}` : ''
  switch (snapshot.phase) {
    case 'recording':
      return (
        <Tooltip content={`${words.recordingTip(shortcut)}${sends}`}>
          <ChatToolButton
            open
            aria-label={words.stopAndPutTheTextIn}
            data-dictation="recording"
            glyph={<VoiceLevel session={session} />}
            label={
              <ThisComputersClock>
                <LiveElapsed startedAt={snapshot.startedAt ?? Date.now()} />
              </ThisComputersClock>
            }
            onMouseDown={keepFocus}
            onClick={dictation.press}
          />
        </Tooltip>
      )
    case 'transcribing':
      return (
        <Tooltip content={`${words.turningTheRecordingIntoText}${sends}`}>
          <ChatToolButton
            aria-label={words.turningTheRecordingIntoText}
            aria-disabled
            data-dictation="transcribing"
            glyph={<WorkingMark label={words.turningTheRecordingIntoText} />}
            label={formatElapsedMs(snapshot.durationMs ?? 0)}
          />
        </Tooltip>
      )
    case 'failed':
      return (
        <Tooltip content={words.failedTip(shortcut)} multiline>
          <ChatToolButton
            warn
            aria-label={words.tryTheRecordingAgain}
            data-dictation="failed"
            glyph={<MicrophoneGlyph className="icon-sm" />}
            label={formatElapsedMs(snapshot.durationMs ?? 0)}
            onMouseDown={keepFocus}
            onClick={dictation.press}
          />
        </Tooltip>
      )
    default:
      return (
        <Tooltip content={words.dictateTip(shortcut)}>
          <IconButton
            size="sm"
            aria-label={words.dictate}
            pressed={snapshot.phase === 'starting' ? true : undefined}
            data-dictation={snapshot.phase}
            onMouseDown={keepFocus}
            onClick={dictation.press}
            className="shrink-0"
          >
            <MicrophoneGlyph className="icon-sm" />
          </IconButton>
        </Tooltip>
      )
  }
}

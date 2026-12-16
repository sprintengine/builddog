import { SPEECH_SAMPLE_RATE } from '../../../../../../shared/speech/wav'
import { speechTakeOf } from './dictationAudio'
// oxlint-disable-next-line import/default -- Vite answers the built worklet's URL as the default export
import workletUrl from './dictationWorklet?worker&url'
import type { DictationWorkletMessage } from './dictationWorklet'
import { DICTATION_MAX_MS, DictationMicrophoneError, type DictationRecording } from './dictationSession'

// The page's half of a recording: the microphone that the system has chosen,
// opened with `getUserMedia`, fed to the AudioWorklet that brings it down to
// 16 kHz mono (`dictationWorklet.ts`), and the samples that come back kept
// until the recording stops, when they become the WAV file that dictation
// sends. Loaded only when a recording starts, so nothing here runs in a window
// that never dictates.

/** The most samples kept: the cap, with a second to spare for the last batches in flight. */
const MOST_SAMPLES = ((DICTATION_MAX_MS + 1_000) / 1_000) * SPEECH_SAMPLE_RATE

function microphoneError(error: unknown): DictationMicrophoneError {
  const name = error instanceof Error || error instanceof DOMException ? error.name : ''
  const message = error instanceof Error || error instanceof DOMException ? error.message : String(error)
  if (name === 'NotAllowedError' || name === 'SecurityError') return new DictationMicrophoneError('refused', message)
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new DictationMicrophoneError('missing', message)
  if (name === 'NotReadableError' || name === 'AbortError') return new DictationMicrophoneError('busy', message)
  return new DictationMicrophoneError('failed', message)
}

/** Open the microphone and start recording; rejects with a `DictationMicrophoneError`. */
export async function startDictationRecording(events: { onLevel(level: number): void }): Promise<DictationRecording> {
  let stream: MediaStream
  try {
    // No device named: the one that the system has chosen.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  } catch (error) {
    throw microphoneError(error)
  }
  const context = new AudioContext()
  const release = () => {
    for (const track of stream.getTracks()) track.stop()
    void context.close().catch(() => undefined)
  }
  let node: AudioWorkletNode
  let source: MediaStreamAudioSourceNode
  try {
    await context.audioWorklet.addModule(workletUrl)
    source = context.createMediaStreamSource(stream)
    node = new AudioWorkletNode(context, 'builddog-dictation', { numberOfInputs: 1, numberOfOutputs: 0 })
    source.connect(node)
    if (context.state === 'suspended') await context.resume()
  } catch (error) {
    release()
    throw microphoneError(error)
  }

  const batches: Float32Array[] = []
  let kept = 0
  let finished: (() => void) | null = null
  node.port.onmessage = (event: MessageEvent<DictationWorkletMessage>) => {
    const message = event.data
    if ('done' in message) {
      finished?.()
      return
    }
    events.onLevel(message.level)
    // Past the cap the session is already stopping it; nothing more is kept.
    if (kept >= MOST_SAMPLES) return
    batches.push(message.samples)
    kept += message.samples.length
  }
  const close = () => {
    node.port.onmessage = null
    try {
      source.disconnect()
      node.disconnect()
    } catch {
      // Already apart.
    }
    release()
  }

  return {
    stop: async () => {
      // The worklet hands over what it holds before it says that it is done.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_000)
        finished = () => {
          clearTimeout(timer)
          resolve()
        }
        node.port.postMessage('stop')
      })
      close()
      return speechTakeOf(batches, MOST_SAMPLES)
    },
    cancel: close,
  }
}

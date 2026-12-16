import { createSpeechResampler, speechLevel } from './dictationAudio'

// The audio thread's half of a recording (`dictationRecorder.ts` is the
// page's half). It takes the microphone's blocks as the device delivers them,
// mixes them to one channel, brings them down to 16 kHz, and hands them to the
// page about ten times a second with the voice's level. Bundled on its own
// (`?worker&url`), so the page loads it from its own origin, as a page with a
// strict script policy (the web client's) allows.

// What the audio thread's scope offers, which the DOM's types do not name.
declare const sampleRate: number
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessorShape): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
type AudioWorkletProcessorShape = AudioWorkletProcessor & {
  process(inputs: Float32Array[][]): boolean
}

/** The name that the page creates the node by. */
const PROCESSOR = 'builddog-dictation'
/** Samples at 16 kHz handed over at a time: a tenth of a second. */
const BATCH = 1_600

/** What the page hears: a batch of samples at 16 kHz and the level of the voice in it, or the end. */
export type DictationWorkletMessage = { samples: Float32Array; level: number } | { done: true }

class DictationProcessor extends AudioWorkletProcessor {
  private readonly resampler = createSpeechResampler(sampleRate)
  private pending: Float32Array[] = []
  private pendingLength = 0
  private stopped = false

  constructor() {
    super()
    // Asked to finish: hand over what is held, say so, and stop.
    this.port.onmessage = () => {
      this.handOver()
      this.stopped = true
      this.port.postMessage({ done: true } satisfies DictationWorkletMessage)
    }
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false
    const channels = inputs[0] ?? []
    const first = channels[0]
    if (!first) return true
    let mono = first
    if (channels.length > 1) {
      mono = new Float32Array(first.length)
      for (const channel of channels)
        for (let index = 0; index < mono.length; index += 1) mono[index]! += channel[index]! / channels.length
    }
    const resampled = this.resampler.push(mono)
    if (resampled.length > 0) {
      this.pending.push(resampled)
      this.pendingLength += resampled.length
    }
    if (this.pendingLength >= BATCH) this.handOver()
    return true
  }

  private handOver(): void {
    if (this.pendingLength === 0) return
    const samples = new Float32Array(this.pendingLength)
    let at = 0
    for (const block of this.pending) {
      samples.set(block, at)
      at += block.length
    }
    this.pending = []
    this.pendingLength = 0
    this.port.postMessage({ samples, level: speechLevel(samples) } satisfies DictationWorkletMessage, [samples.buffer])
  }
}

registerProcessor(PROCESSOR, DictationProcessor)

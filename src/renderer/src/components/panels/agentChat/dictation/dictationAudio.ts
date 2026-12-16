import { SPEECH_SAMPLE_RATE, floatToPcm16, pcm16ToWav } from '../../../../../../shared/speech/wav'

// A recording's sound, from the microphone's samples to the WAV file that
// dictation sends. Pure, with no audio APIs, so that the audio thread
// (`dictationWorklet.ts`) and the page (`dictationRecorder.ts`) share it and a
// test can run it.
//
// The microphone's samples, at whatever rate the audio device runs (44.1 or
// 48 kHz, usually), brought down to the 16 kHz that dictation sends, a block
// at a time as the audio thread hands them over (`dictationWorklet.ts`).
//
// Each sample that dictation sends is the average of the device's samples
// that fall in its slot. An average is a plain low-pass filter, which keeps
// the sound above 8 kHz from folding back into the speech as noise, and it
// carries across blocks, so the joins between them do not click. A device
// slower than 16 kHz (rare) is brought up by holding each sample for as many
// slots as it covers.

export type SpeechResampler = {
  /** Take one block of mono samples; answer the samples at 16 kHz that it completes. */
  push(input: Float32Array): Float32Array
}

export function createSpeechResampler(inputRate: number, outputRate: number = SPEECH_SAMPLE_RATE): SpeechResampler {
  // How many input samples one output sample covers.
  const step = inputRate / outputRate
  let sum = 0
  let count = 0
  // Where, counted in input samples, the slot being filled ends.
  let slotEnd = step
  // How many input samples have been taken.
  let taken = 0
  return {
    push(input) {
      const output: number[] = []
      for (let index = 0; index < input.length; index += 1) {
        const sample = input[index]!
        taken += 1
        if (step < 1) {
          // Each input sample fills every output slot that ends inside it.
          while (slotEnd <= taken) {
            output.push(sample)
            slotEnd += step
          }
          continue
        }
        sum += sample
        count += 1
        if (taken >= slotEnd) {
          output.push(sum / count)
          sum = 0
          count = 0
          slotEnd += step
        }
      }
      return Float32Array.from(output)
    },
  }
}

/** The loudness of a block of samples, 0 to 1, for a voice level that a person reads. */
export function speechLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let squares = 0
  for (let index = 0; index < samples.length; index += 1) squares += samples[index]! * samples[index]!
  const rms = Math.sqrt(squares / samples.length)
  // Speech sits far below full scale: decibels from -60 to 0 read as 0 to 1.
  const decibels = 20 * Math.log10(Math.max(rms, 1e-6))
  return Math.max(0, Math.min(1, (decibels + 60) / 60))
}

/** Shorter than this is an accidental tap, not something said. */
const SHORTEST_MS = 300

/**
 * The batches that a recording kept, at 16 kHz, as the WAV file that
 * dictation sends and how long it is: at most `maxSamples` of them, and null
 * for a recording too short to have said anything.
 */
export function speechTakeOf(
  batches: readonly Float32Array[],
  maxSamples: number,
): { wav: Uint8Array; durationMs: number } | null {
  const total = batches.reduce((sum, batch) => sum + batch.length, 0)
  const length = Math.min(total, maxSamples)
  const durationMs = Math.round((length / SPEECH_SAMPLE_RATE) * 1_000)
  if (durationMs < SHORTEST_MS) return null
  const samples = new Float32Array(length)
  let at = 0
  for (const batch of batches) {
    if (at >= length) break
    const part = batch.subarray(0, length - at)
    samples.set(part, at)
    at += part.length
  }
  return { wav: pcm16ToWav(floatToPcm16(samples), SPEECH_SAMPLE_RATE), durationMs }
}

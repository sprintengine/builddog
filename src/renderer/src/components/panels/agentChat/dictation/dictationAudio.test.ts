import { describe, expect, test } from 'vitest'

import { isSpeechWav, readSpeechWav } from '../../../../../../shared/speech/wav'
import { createSpeechResampler, speechLevel, speechTakeOf } from './dictationAudio'

const tone = (rate: number, seconds: number, hz: number, amplitude = 0.5) =>
  Float32Array.from(
    { length: Math.round(rate * seconds) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * hz * index) / rate),
  )

/** The samples in blocks of the audio thread's size, through one resampler. */
function resampleInBlocks(input: Float32Array, rate: number, block = 128): Float32Array[] {
  const resampler = createSpeechResampler(rate)
  const out: Float32Array[] = []
  for (let at = 0; at < input.length; at += block) out.push(resampler.push(input.subarray(at, at + block)))
  return out
}

describe('the resampler', () => {
  test('brings 48 kHz down to 16 kHz, a block at a time, with no sample lost at the joins', () => {
    const batches = resampleInBlocks(tone(48_000, 1, 440), 48_000)
    expect(batches.reduce((sum, batch) => sum + batch.length, 0)).toBe(16_000)
  })

  test('brings 44.1 kHz down to 16 kHz', () => {
    const batches = resampleInBlocks(tone(44_100, 2, 440), 44_100)
    const total = batches.reduce((sum, batch) => sum + batch.length, 0)
    expect(Math.abs(total - 32_000)).toBeLessThanOrEqual(1)
  })

  test('keeps speech and takes out what is above what 16 kHz can carry', () => {
    const level = (hz: number) => {
      const out = resampleInBlocks(tone(48_000, 0.5, hz), 48_000)
      const samples = Float32Array.from(out.flatMap((batch) => [...batch]))
      return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
    }
    // A voice at 300 Hz keeps nearly all of its loudness; a 15 kHz whine loses most of it.
    expect(level(300)).toBeGreaterThan(0.34)
    expect(level(15_000)).toBeLessThan(0.15)
  })

  test('brings a slower device up to 16 kHz', () => {
    const batches = resampleInBlocks(tone(8_000, 1, 200), 8_000)
    expect(batches.reduce((sum, batch) => sum + batch.length, 0)).toBe(16_000)
  })
})

describe('the WAV file that dictation sends', () => {
  test('is 16 kHz, mono, 16-bit PCM, as long as the recording', () => {
    const take = speechTakeOf(resampleInBlocks(tone(48_000, 1.5, 440), 48_000), Number.MAX_SAFE_INTEGER)
    expect(take).not.toBeNull()
    const info = readSpeechWav(take!.wav)
    expect(isSpeechWav(info)).toBe(true)
    expect(info!.durationMs).toBe(1_500)
    expect(take!.durationMs).toBe(1_500)
    expect(take!.wav.length).toBe(44 + 24_000 * 2)
  })

  test('is held to the cap', () => {
    const take = speechTakeOf([new Float32Array(16_000), new Float32Array(16_000)], 24_000)
    expect(take!.durationMs).toBe(1_500)
  })

  test('is not made of a tap too short to have said anything', () => {
    expect(speechTakeOf([new Float32Array(1_000)], Number.MAX_SAFE_INTEGER)).toBeNull()
  })
})

test('the voice level reads silence as nothing and a loud voice as nearly full', () => {
  expect(speechLevel(new Float32Array(160))).toBe(0)
  expect(speechLevel(tone(16_000, 0.1, 300, 0.7))).toBeGreaterThan(0.85)
  expect(speechLevel(new Float32Array(0))).toBe(0)
})

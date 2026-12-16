import { expect, test } from 'vitest'

import { downsampleSpeech, encodeSpeechWav, floatToPcm16, isSpeechWav, pcm16ToWav, readSpeechWav } from './wav'

test('a recording becomes a 16 kHz mono 16-bit WAV whose header reads back the same', () => {
  const second = new Float32Array(48_000).map((_, index) => Math.sin(index / 10) * 0.5)
  const wav = encodeSpeechWav(second, 48_000)
  const info = readSpeechWav(wav)
  expect(isSpeechWav(info)).toBe(true)
  expect(info).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16, dataOffset: 44 })
  expect(info?.dataBytes).toBe(32_000)
  expect(info?.durationMs).toBe(1000)
  expect(wav.length).toBe(44 + 32_000)
})

test('samples are clamped into 16-bit PCM', () => {
  expect([...floatToPcm16(new Float32Array([-2, -1, 0, 1, 2]))]).toEqual([-32768, -32768, 0, 32767, 32767])
})

test('a recording already at 16 kHz is not resampled', () => {
  const input = new Float32Array([0.1, 0.2, 0.3])
  expect(downsampleSpeech(input, 16_000)).toBe(input)
})

test('a header that is not 16 kHz mono 16-bit PCM is read, and is not taken', () => {
  const stereo = pcm16ToWav(new Int16Array(10), 44_100)
  new DataView(stereo.buffer).setUint16(22, 2, true)
  const info = readSpeechWav(stereo)
  expect(info).toMatchObject({ sampleRate: 44_100, channels: 2 })
  expect(isSpeechWav(info)).toBe(false)
})

test('chunks before the samples are skipped, as a WAV reader skips them', () => {
  const plain = pcm16ToWav(new Int16Array([1, 2, 3]))
  // A LIST chunk of 5 bytes, padded to 6, between the format and the samples.
  const list = new Uint8Array([0x4c, 0x49, 0x53, 0x54, 5, 0, 0, 0, 1, 2, 3, 4, 5, 0])
  const bytes = new Uint8Array(plain.length + list.length)
  bytes.set(plain.subarray(0, 36))
  bytes.set(list, 36)
  bytes.set(plain.subarray(36), 36 + list.length)
  const info = readSpeechWav(bytes)
  expect(isSpeechWav(info)).toBe(true)
  expect(info?.dataBytes).toBe(6)
  expect(info?.dataOffset).toBe(36 + list.length + 8)
})

test('bytes that are not a WAV file are refused', () => {
  expect(readSpeechWav(new Uint8Array(0))).toBeNull()
  expect(readSpeechWav(new TextEncoder().encode('RIFF....AVI LIST'))).toBeNull()
  // A data chunk with no format chunk before it.
  const noFormat = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WAVEdata\u0002\u0000\u0000\u0000ab')
  expect(readSpeechWav(noFormat)).toBeNull()
})

test('a data chunk that claims more than the file holds is read as what it holds', () => {
  const wav = pcm16ToWav(new Int16Array(100))
  new DataView(wav.buffer).setUint32(40, 1_000_000, true)
  expect(readSpeechWav(wav)?.dataBytes).toBe(200)
})

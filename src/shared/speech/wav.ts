// The one audio format that dictation sends: a WAV file of 16 kHz, mono,
// 16-bit PCM, about 1.9 MB a minute. A client records at whatever rate its
// microphone gives, turns the samples into this with `encodeSpeechWav`, and
// uploads the file (`uploads.begin` with `purpose: 'audio'`). The server reads
// the header back with `readSpeechWav` before a provider is handed the file,
// so a provider is only ever handed what the SDK promises it
// (`SPEECH_AUDIO_FORMAT`).
//
// Pure, with no Node or DOM APIs, so that the desktop's window, the phone and
// the server share it.

/** The sample rate that dictation sends. */
export const SPEECH_SAMPLE_RATE = 16_000

/** The size of the header that `encodeSpeechWav` writes. */
const HEADER_BYTES = 44

/** Linear interpolation from `inputRate` down to `targetRate`; the input itself when no change is needed. */
export function downsampleSpeech(
  input: Float32Array,
  inputRate: number,
  targetRate: number = SPEECH_SAMPLE_RATE,
): Float32Array {
  if (targetRate >= inputRate || input.length === 0) return input
  const ratio = inputRate / targetRate
  const length = Math.floor(input.length / ratio)
  const output = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio
    const lower = Math.floor(position)
    const upper = Math.min(lower + 1, input.length - 1)
    const weight = position - lower
    output[index] = input[lower]! * (1 - weight) + input[upper]! * weight
  }
  return output
}

/** Samples between -1 and 1 as signed 16-bit PCM. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let index = 0; index < input.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, input[index]!))
    output[index] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
  }
  return output
}

/** Mono 16-bit PCM at `sampleRate` in a canonical 44-byte WAV header. */
export function pcm16ToWav(samples: Int16Array, sampleRate: number = SPEECH_SAMPLE_RATE): Uint8Array {
  const dataBytes = samples.length * 2
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let index = 0; index < samples.length; index += 1) view.setInt16(HEADER_BYTES + index * 2, samples[index]!, true)
  return bytes
}

/** A recording's samples, at the rate that they were taken at, as the WAV file that dictation sends. */
export function encodeSpeechWav(input: Float32Array, inputRate: number): Uint8Array {
  return pcm16ToWav(floatToPcm16(downsampleSpeech(input, inputRate)), SPEECH_SAMPLE_RATE)
}

/** What a WAV file's header says. */
export type SpeechWavInfo = {
  format: number
  sampleRate: number
  channels: number
  bitsPerSample: number
  /** Where the samples start, and how many bytes of them there are in the file. */
  dataOffset: number
  dataBytes: number
  durationMs: number
}

/**
 * What a WAV file's header says, or null when the bytes are not a RIFF WAVE
 * file with a format chunk and a data chunk. Chunks that it does not know are
 * skipped, as a WAV reader does. A data chunk that claims more bytes than the
 * file holds is read as what the file holds.
 */
export function readSpeechWav(bytes: Uint8Array): SpeechWavInfo | null {
  if (bytes.length < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4))
  if (ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return null
  let format: Pick<SpeechWavInfo, 'format' | 'sampleRate' | 'channels' | 'bitsPerSample'> | null = null
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = ascii(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) return null
      format = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      }
    } else if (id === 'data') {
      if (!format) return null
      const dataBytes = Math.min(size, bytes.length - body)
      const bytesPerSecond = format.sampleRate * format.channels * (format.bitsPerSample / 8)
      return {
        ...format,
        dataOffset: body,
        dataBytes,
        durationMs: bytesPerSecond > 0 ? Math.round((dataBytes / bytesPerSecond) * 1000) : 0,
      }
    }
    // Chunks are padded to an even length.
    offset = body + size + (size % 2)
  }
  return null
}

/** Whether a header describes the audio that dictation sends: 16 kHz, mono, 16-bit PCM. */
export function isSpeechWav(info: SpeechWavInfo | null): info is SpeechWavInfo {
  return (
    info !== null &&
    info.format === 1 &&
    info.sampleRate === SPEECH_SAMPLE_RATE &&
    info.channels === 1 &&
    info.bitsPerSample === 16
  )
}

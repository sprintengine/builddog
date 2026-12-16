// Dictation through a paired computer, as rules. Kept free of React Native and
// of the native recorder so the regression suite runs the same rules that the
// composer does.
//
// The phone can turn speech into text in one of two places: on the phone,
// with Apple's or Google's recogniser (`useDictation.ts`), or on the computer
// that runs the chat, with a speech provider that one of its extensions
// contributes (`speech.transcribe`). The person chooses in Settings. Until they
// do, the computer is used whenever it offers a provider, and the phone
// otherwise. Once they choose, the choice holds: a computer that cannot be
// reached, or has no provider, is said in a toast, and the phone's recogniser
// is never used in its place.

import {
  SPEECH_SAMPLE_RATE,
  floatToPcm16,
  isSpeechWav,
  pcm16ToWav,
  readSpeechWav,
} from "../../../../src/shared/speech/wav";
import { STUDIO_SPEECH_CONTEXT_MAX_CHARS } from "../../../../packages/studio-protocol/src/public";

/** Where the person chose that dictation is turned into text. Null until they choose. */
export type DictationChoice = "phone" | "machine" | null;

/** Where one tap of the microphone sends the voice. */
export type DictationDestination = "phone" | "machine";

/**
 * Where a tap of the microphone in a chat sends the voice. A choice the person
 * made holds whatever the chat's computer offers: "machine" goes to the
 * computer even when it has no provider, so that the tap can say so rather
 * than quietly use the phone. With no choice, the computer is used when it
 * was last heard to offer a provider, and the phone otherwise.
 */
export function dictationDestination(choice: DictationChoice, machineOffers: boolean): DictationDestination {
  if (choice !== null) return choice;
  return machineOffers ? "machine" : "phone";
}

/**
 * Which of the two choices Settings shows as chosen, before there is a chat
 * to ask about: the computer once any paired computer offers a provider, and
 * the phone otherwise.
 */
export function dictationChoiceShown(choice: DictationChoice, machinesOffering: number): DictationDestination {
  return dictationDestination(choice, machinesOffering > 0);
}

/**
 * Whether Settings offers the choice at all. It is shown once a paired
 * computer offers speech, and also while "machine" is chosen and none does,
 * so that the person can still choose the phone again.
 */
export function dictationChoiceOffered(choice: DictationChoice, machinesOffering: number): boolean {
  return machinesOffering > 0 || choice === "machine";
}

/** A stored choice read back, with anything unknown read as no choice. */
export function readDictationChoice(value: unknown): DictationChoice {
  return value === "phone" || value === "machine" ? value : null;
}

/**
 * The draft around where the words will land, for the provider's polish to
 * read: at most `STUDIO_SPEECH_CONTEXT_MAX_CHARS` on each side. Dictation adds
 * its words at the end of the draft (`joinDictation`), so everything before is
 * the draft's tail and nothing comes after. A cut that would split a
 * character made of two code units leaves the half out. Undefined when the
 * draft is empty.
 */
export function dictationContext(draft: string, at: number = draft.length): { before?: string; after?: string } | undefined {
  const cut = Math.max(0, Math.min(at, draft.length));
  let before = draft.slice(Math.max(0, cut - STUDIO_SPEECH_CONTEXT_MAX_CHARS), cut);
  let after = draft.slice(cut, cut + STUDIO_SPEECH_CONTEXT_MAX_CHARS);
  if (before.length > 0 && isLowSurrogate(before.charCodeAt(0))) before = before.slice(1);
  if (after.length > 0 && isHighSurrogate(after.charCodeAt(after.length - 1))) after = after.slice(0, -1);
  if (!before.trim() && !after.trim()) return undefined;
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * How loud the voice is, from 0 to 1, for the meter on the microphone: the
 * recorder's level in dBFS, with -50 dB and quieter as silence.
 */
export function meterLevel(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 50) / 50));
}

/** How many of the latest levels the meter draws, one bar each. */
export const METER_BARS = 5;

/** The meter's levels with the newest added and the oldest let go of. */
export function nextLevels(levels: readonly number[], level: number): number[] {
  return [...levels, level].slice(-METER_BARS);
}

/** How long the microphone has recorded, as the clock beside the meter shows it: 0:07, 1:42, 10:00. */
export function elapsedClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest}`;
}

/**
 * The size of each piece that a recording is uploaded in. The desktop names
 * its own largest piece when the upload begins, and the smaller of the two is
 * used.
 */
export const SPEECH_PIECE_BYTES = 512 * 1024;

/** Where each piece of an upload starts and how long it is, in the order that they are sent. */
export function uploadPieces(byteLength: number, chunkBytes: number): { offset: number; length: number }[] {
  const size = Math.max(1, Math.min(chunkBytes > 0 ? chunkBytes : SPEECH_PIECE_BYTES, SPEECH_PIECE_BYTES));
  const pieces: { offset: number; length: number }[] = [];
  for (let offset = 0; offset < byteLength; offset += size) pieces.push({ offset, length: Math.min(size, byteLength - offset) });
  return pieces;
}

/**
 * The shortest recording worth sending. A tap and a tap again records a few
 * hundred milliseconds of nothing, and a provider asked about it answers
 * nothing too.
 */
export const SHORTEST_RECORDING_MS = 300;

/** A recording as dictation sends it: a WAV file of 16 kHz, mono, 16-bit PCM. */
export type SpeechRecording = {
  /** The file's bytes. */
  wav: Uint8Array;
  durationMs: number;
  /** Whether these are the recorder's own bytes, which then need not be written again. */
  unchanged: boolean;
};

const HEADER_BYTES = 44;
const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

/**
 * A recorder's WAV file as the WAV file that dictation sends, or null when it
 * holds no audio that can be read. The phone's recorder writes the right
 * format already, and then the bytes are used as they are, unless the header
 * is not the plain 44 bytes (iOS pads it with a chunk of its own) or its sizes
 * were never written (a recording cut short). Anything else is converted here,
 * on the phone: 16-bit or 32-bit float samples, any number of channels mixed
 * down to one, at any rate, resampled to 16 kHz.
 */
export function speechRecording(bytes: Uint8Array): SpeechRecording | null {
  const info = readSpeechWav(bytes);
  if (!info) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const claimed = view.getUint32(info.dataOffset - 4, true);
  const held = bytes.length - info.dataOffset;
  // A size of nothing, or of more than the file holds, was never written: the samples run to the end.
  const dataBytes = claimed > 0 && claimed <= held ? claimed : held;
  const frameBytes = info.channels * (info.bitsPerSample / 8);
  if (frameBytes <= 0 || info.sampleRate <= 0) return null;
  const frames = Math.floor(dataBytes / frameBytes);
  // Asked as a plain yes or no: what is not dictation's format is still a WAV file to convert.
  const ready: boolean = isSpeechWav(info);
  if (ready) {
    const durationMs = Math.round((frames / SPEECH_SAMPLE_RATE) * 1000);
    if (info.dataOffset === HEADER_BYTES && claimed === dataBytes && bytes.length === HEADER_BYTES + dataBytes)
      return { wav: bytes, durationMs, unchanged: true };
    const samples = new Int16Array(frames);
    for (let index = 0; index < frames; index += 1) samples[index] = view.getInt16(info.dataOffset + index * 2, true);
    return { wav: pcm16ToWav(samples, SPEECH_SAMPLE_RATE), durationMs, unchanged: false };
  }
  const read = sampleReader(view, info.format, info.bitsPerSample);
  if (!read) return null;
  const mono = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < info.channels; channel += 1)
      sum += read(info.dataOffset + frame * frameBytes + channel * (info.bitsPerSample / 8));
    mono[frame] = sum / info.channels;
  }
  const resampled = resample(mono, info.sampleRate, SPEECH_SAMPLE_RATE);
  return {
    wav: pcm16ToWav(floatToPcm16(resampled), SPEECH_SAMPLE_RATE),
    durationMs: Math.round((resampled.length / SPEECH_SAMPLE_RATE) * 1000),
    unchanged: false,
  };
}

/** How to read one sample, from -1 to 1, of a format: 16-bit integers or 32-bit floats. */
function sampleReader(view: DataView, format: number, bits: number): ((offset: number) => number) | null {
  const integer = format === FORMAT_PCM || format === FORMAT_EXTENSIBLE;
  if (integer && bits === 16) return (offset) => view.getInt16(offset, true) / 0x8000;
  if ((format === FORMAT_FLOAT || format === FORMAT_EXTENSIBLE) && bits === 32)
    return (offset) => view.getFloat32(offset, true);
  return null;
}

/** Linear interpolation from one rate to another, up or down; the input itself when the rates agree. */
export function resample(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate || input.length === 0) return input;
  const ratio = inputRate / outputRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const lower = Math.min(Math.floor(position), input.length - 1);
    const upper = Math.min(lower + 1, input.length - 1);
    const weight = position - lower;
    output[index] = input[lower]! * (1 - weight) + input[upper]! * weight;
  }
  return output;
}

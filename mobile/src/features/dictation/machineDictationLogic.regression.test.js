const { Buffer } = require("node:buffer");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  SPEECH_PIECE_BYTES,
  dictationChoiceOffered,
  dictationChoiceShown,
  dictationContext,
  dictationDestination,
  elapsedClock,
  meterLevel,
  nextLevels,
  readDictationChoice,
  resample,
  speechRecording,
  uploadPieces,
} = require("../../../.mobile-test-build/mobile/src/features/dictation/machineDictationLogic.js");
const { isSpeechWav, pcm16ToWav, readSpeechWav } = require("../../../.mobile-test-build/src/shared/speech/wav.js");

// ── Where the voice goes ────────────────────────────────────────────────────

test("with no choice, the chat's desktop is used when it offers a provider", () => {
  assert.equal(dictationDestination(null, true), "machine");
});

test("with no choice, a desktop with no provider leaves dictation on the phone", () => {
  assert.equal(dictationDestination(null, false), "phone");
});

test("a desktop chosen stays chosen when it has no provider, so the tap can say so", () => {
  // Never a quiet fall back to the phone's recogniser: the tap goes to the
  // desktop, and the desktop's answer is what the person is told.
  assert.equal(dictationDestination("machine", false), "machine");
  assert.equal(dictationDestination("machine", true), "machine");
});

test("the phone chosen is the phone, whatever the desktop offers", () => {
  assert.equal(dictationDestination("phone", true), "phone");
});

test("Settings offers the choice once a desktop offers speech, or while the desktop is chosen", () => {
  assert.equal(dictationChoiceOffered(null, 0), false);
  assert.equal(dictationChoiceOffered("phone", 0), false);
  assert.equal(dictationChoiceOffered(null, 1), true);
  assert.equal(dictationChoiceOffered("machine", 0), true, "the phone can still be chosen again");
  assert.equal(dictationChoiceShown(null, 2), "machine");
  assert.equal(dictationChoiceShown(null, 0), "phone");
  assert.equal(dictationChoiceShown("phone", 2), "phone");
});

test("a stored choice that is not one of the two reads as no choice", () => {
  assert.equal(readDictationChoice("machine"), "machine");
  assert.equal(readDictationChoice("phone"), "phone");
  assert.equal(readDictationChoice("desktop"), null);
  assert.equal(readDictationChoice(undefined), null);
});

// ── The draft around the words ──────────────────────────────────────────────

test("the context is the draft before where the words land, at most a thousand characters", () => {
  assert.deepEqual(dictationContext("Fix the gateway. "), { before: "Fix the gateway. " });
  const long = "a".repeat(1_500);
  assert.equal(dictationContext(long).before.length, 1_000);
  assert.equal(dictationContext(long).after, undefined);
  assert.deepEqual(dictationContext("before after", 7), { before: "before ", after: "after" });
  assert.equal(dictationContext(""), undefined);
  assert.equal(dictationContext("   "), undefined);
});

test("the context never cuts a character in half", () => {
  const draft = `${"😀".repeat(600)}`;
  const { before } = dictationContext(draft);
  assert.ok(before.length <= 1_000);
  assert.equal(before.length % 2, 0, "whole surrogate pairs only");
  assert.ok(!/^[\uDC00-\uDFFF]/u.test(before));
});

// ── Upload pieces ───────────────────────────────────────────────────────────

test("a recording goes up in pieces of 512 KB, the last one shorter", () => {
  const size = 1_300_000;
  const pieces = uploadPieces(size, 512 * 1024);
  assert.deepEqual(
    pieces.map((piece) => piece.length),
    [524_288, 524_288, 251_424],
  );
  assert.deepEqual(
    pieces.map((piece) => piece.offset),
    [0, 524_288, 1_048_576],
  );
  assert.equal(
    pieces.reduce((sum, piece) => sum + piece.length, 0),
    size,
  );
});

test("pieces are never larger than 512 KB, nor than the desktop asks", () => {
  assert.ok(uploadPieces(3_000_000, 4 * 1024 * 1024).every((piece) => piece.length <= SPEECH_PIECE_BYTES));
  assert.ok(uploadPieces(1_000_000, 100_000).every((piece) => piece.length <= 100_000));
  assert.equal(uploadPieces(1_000_000, 100_000).length, 10);
  assert.deepEqual(uploadPieces(44, 512 * 1024), [{ offset: 0, length: 44 }]);
  assert.deepEqual(uploadPieces(0, 512 * 1024), []);
});

// ── The WAV file ────────────────────────────────────────────────────────────

/** A WAV file with any format chunk, extra chunks and a data size of choice. */
function wavFile({ format = 1, channels = 1, rate = 16_000, bits = 16, samples, extra = [], claimed }) {
  const data = Buffer.from(samples);
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(format, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate * channels * (bits / 8), 8);
  fmt.writeUInt16LE(channels * (bits / 8), 12);
  fmt.writeUInt16LE(bits, 14);
  const chunk = (id, body, size = body.length) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, "ascii");
    head.writeUInt32LE(size, 4);
    return Buffer.concat([head, body]);
  };
  const body = Buffer.concat([
    Buffer.from("WAVE", "ascii"),
    chunk("fmt ", fmt),
    ...extra.map(([id, bytes]) => chunk(id, bytes)),
    chunk("data", data, claimed ?? data.length),
  ]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(body.length, 4);
  return new Uint8Array(Buffer.concat([riff, body]));
}

function int16(values) {
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => bytes.writeInt16LE(value, index * 2));
  return bytes;
}

function float32(values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return bytes;
}

test("the recorder's own file is sent as it is when it is already the plain format", () => {
  const samples = new Int16Array(16_000).map((_, index) => (index % 100) * 10);
  const wav = pcm16ToWav(samples, 16_000);
  const read = speechRecording(wav);
  assert.equal(read.unchanged, true);
  assert.equal(read.wav, wav);
  assert.equal(read.durationMs, 1_000);
});

test("a padded header, as iOS writes, is written again as the plain 44 bytes with the same samples", () => {
  const values = [1, -2, 300, -400, 32_767, -32_768];
  const file = wavFile({ samples: int16(values), extra: [["FLLR", Buffer.alloc(4_000)]] });
  const read = speechRecording(file);
  assert.equal(read.unchanged, false);
  const info = readSpeechWav(read.wav);
  assert.ok(isSpeechWav(info));
  assert.equal(info.dataOffset, 44);
  assert.equal(info.dataBytes, values.length * 2);
  const view = new DataView(read.wav.buffer, read.wav.byteOffset);
  assert.deepEqual(values.map((_, index) => view.getInt16(44 + index * 2, true)), values);
});

test("a recording whose sizes were never written is read to the end of the file", () => {
  const values = new Array(800).fill(1_000);
  const file = wavFile({ samples: int16(values), claimed: 0 });
  const read = speechRecording(file);
  assert.equal(readSpeechWav(read.wav).dataBytes, 1_600);
  assert.equal(read.durationMs, 50);
});

test("stereo floats at 48 kHz are mixed down and resampled to 16 kHz, mono, 16-bit", () => {
  const frames = 48_000;
  const values = [];
  for (let frame = 0; frame < frames; frame += 1) values.push(0.5, 0);
  const file = wavFile({ format: 3, channels: 2, rate: 48_000, bits: 32, samples: float32(values) });
  const read = speechRecording(file);
  const info = readSpeechWav(read.wav);
  assert.ok(isSpeechWav(info), "16 kHz, mono, 16-bit PCM");
  assert.equal(info.dataOffset, 44);
  assert.equal(info.dataBytes, 16_000 * 2);
  assert.equal(read.durationMs, 1_000);
  const view = new DataView(read.wav.buffer, read.wav.byteOffset);
  // (0.5 + 0) / 2 is a quarter of full scale.
  assert.equal(view.getInt16(44 + 100 * 2, true), Math.trunc(0.25 * 0x7fff));
});

test("8 kHz is resampled up to 16 kHz", () => {
  const file = wavFile({ rate: 8_000, samples: int16(new Array(8_000).fill(0)) });
  const read = speechRecording(file);
  assert.equal(readSpeechWav(read.wav).sampleRate, 16_000);
  assert.equal(read.durationMs, 1_000);
  assert.equal(resample(new Float32Array([0, 1]), 8_000, 16_000).length, 4);
});

test("a file that is not a WAV file, or in a format that cannot be read, is no recording", () => {
  assert.equal(speechRecording(new Uint8Array([1, 2, 3])), null);
  assert.equal(speechRecording(wavFile({ bits: 8, samples: Buffer.alloc(10) })), null);
});

// ── The meter ───────────────────────────────────────────────────────────────

test("the meter reads -50 dB and quieter as silence, and 0 dB as full", () => {
  assert.equal(meterLevel(-160), 0);
  assert.equal(meterLevel(-50), 0);
  assert.equal(meterLevel(-25), 0.5);
  assert.equal(meterLevel(0), 1);
  assert.equal(meterLevel(Number.NaN), 0);
  assert.deepEqual(nextLevels([0.1, 0.2, 0.3, 0.4, 0.5], 0.6), [0.2, 0.3, 0.4, 0.5, 0.6]);
});

test("the clock reads minutes and seconds", () => {
  assert.equal(elapsedClock(0), "0:00");
  assert.equal(elapsedClock(7_400), "0:07");
  assert.equal(elapsedClock(102_000), "1:42");
  assert.equal(elapsedClock(600_000), "10:00");
});

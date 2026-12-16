import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import * as LegacyFileSystem from "expo-file-system/legacy";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";

import { speechRecording } from "./machineDictationLogic";
import type { MachineRecorder, MachineRecording } from "./machineDictation";

// The phone's recorder for dictation through a paired desktop: the app's own
// native module (`modules/voice-recorder`, AVAudioRecorder on iOS and
// AudioRecord on Android), which writes the microphone straight into a WAV
// file of 16 kHz, mono, 16-bit PCM, the one format a desktop transcribes.
//
// The speech recogniser that the phone's own dictation uses can keep what it
// heard, but only while it recognises: the voice would go to Apple or Google
// as well, it needs the recogniser to be there and switched on, and Android
// keeps nothing before version 13. A general audio library records Android
// only through MediaRecorder, which writes compressed audio and no PCM, and
// the phone has nothing to decode that with. So the app records itself.
//
// The microphone is asked for with the recogniser module's microphone-only
// request, which asks for no speech recognition permission.

interface VoiceRecorderNative {
  start(): Promise<string>;
  stop(): Promise<string | null>;
  cancel(): Promise<void>;
  level(): number;
}

const native = requireOptionalNativeModule<VoiceRecorderNative>("SprintEngineVoiceRecorder");

/** Whether this build has the recorder: one built before it does not, and says so rather than dictating on the phone. */
export const voiceRecorderPresent = native !== null;

export const voiceRecorder: MachineRecorder = {
  async allow() {
    const permission = await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync();
    return permission.granted;
  },
  async start() {
    // not-copy: the composer checks `voiceRecorderPresent` first and says so in its own words.
    if (!native) throw new Error("no recorder");
    await native.start();
  },
  async stop() {
    return native ? native.stop() : null;
  },
  async cancel() {
    await native?.cancel();
  },
  level() {
    return native ? native.level() : -160;
  },
};

/**
 * The recording at `uri` as dictation sends it. The recorder's file is used
 * as it is when its header is the plain one; otherwise (iOS pads its header,
 * and a recording cut short never had its sizes written) the WAV file is
 * written again beside it and the recorder's file is deleted.
 */
export async function prepareRecording(uri: string): Promise<MachineRecording | null> {
  const file = new File(uri);
  if (!file.exists) return null;
  const read = speechRecording(await file.bytes());
  if (!read) {
    removeRecording(uri);
    return null;
  }
  if (read.unchanged) return { uri, byteLength: read.wav.length, durationMs: read.durationMs };
  const written = new File(Paths.cache, `dictation-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.wav`);
  written.write(read.wav);
  removeRecording(uri);
  return { uri: written.uri, byteLength: read.wav.length, durationMs: read.durationMs };
}

/** One piece of a recording, as base64, read from its file as it goes. */
export function readRecordingPiece(uri: string) {
  return (offset: number, length: number) =>
    LegacyFileSystem.readAsStringAsync(uri, { encoding: LegacyFileSystem.EncodingType.Base64, position: offset, length });
}

/** Delete a recording's file; one that is already gone is fine. */
export function removeRecording(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The cache is cleared by the system in time.
  }
}

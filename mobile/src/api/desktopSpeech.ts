import { StudioError, studioOffers, type StudioClient } from "../../../packages/client-runtime/src/public";
import {
  STUDIO_SPEECH_AUDIO,
  studioGrantAllowsTopic,
  type StudioSpeechStatus,
  type StudioWelcomeFrame,
} from "../../../packages/studio-protocol/src/public";
import { uploadPieces } from "../features/dictation/machineDictationLogic";
import { desktopStudio, onDesktopStudioBack, watchDesktopStudio, type DesktopTarget } from "./desktopStudio";
import { copy } from "../../../src/shared/copy";

// Dictation through a paired desktop: what the phone asks of the desktop's
// Studio to turn a recording into text there (`speech.*` in the Studio
// protocol, `packages/studio-protocol/src/speech.ts`). The recording is staged
// as an upload of `purpose: 'audio'`, in pieces, as a picture is, and spent by
// `speech.transcribe`, which answers the text.
//
// The phone asks the desktop that it is paired with, never a chat container:
// a container's server hosts no extensions, so it has no speech provider, and
// the text comes back to the phone whichever server ran the chat.
//
// What each desktop offers is kept here as it was last heard (`speech.status`,
// then each `speech.changed`), so that a composer knows, at a tap, whether the
// desktop offered a provider, and Settings knows which desktops do.

/** The desktop's own Studio, whichever server the chat runs on. */
export function speechTarget(target: DesktopTarget): DesktopTarget {
  return { baseUrl: target.baseUrl, deviceToken: target.deviceToken };
}

/** Whether a desktop, by its welcome, lets this pairing dictate there: it serves speech, and the grant may stage and transcribe. */
export function speechServed(welcome: Pick<StudioWelcomeFrame, "capabilities" | "grant"> | null): boolean {
  return (
    !!welcome &&
    studioOffers(welcome, "speech.status") &&
    studioOffers(welcome, "speech.transcribe") &&
    studioOffers(welcome, "uploads.begin")
  );
}

/** Whether a status has a provider that `speech.transcribe` would use. */
export function speechOffers(status: StudioSpeechStatus | null | undefined): boolean {
  return !!status && status.selected !== null;
}

/** Why a desktop cannot transcribe now, in the toast's words, or null when it can. */
export function speechRefusal(
  name: string,
  served: boolean,
  status: StudioSpeechStatus | null,
): { title: string; message: string } | null {
  const words = copy.phone.dictation.machineDictation;
  if (!served) return { title: words.noProvider(name), message: words.notServed(name) };
  if (!status || status.selected !== null) return null;
  if (status.providers.length > 1) return { title: words.noProviderChosen(name), message: words.chooseAProvider(name) };
  return { title: words.noProvider(name), message: words.installAProvider(name) };
}

// ── What each desktop offers ────────────────────────────────────────────────

type Heard = { served: boolean; status: StudioSpeechStatus | null };

const heard = new Map<string, Heard>();
const listeners = new Map<string, Set<() => void>>();
const watches = new Map<string, { count: number; stop: () => void }>();

function keyOf(target: DesktopTarget): string {
  return `${target.baseUrl}\n${target.deviceToken}`;
}

function publish(key: string, next: Heard): void {
  const before = heard.get(key);
  if (before && before.served === next.served && JSON.stringify(before.status) === JSON.stringify(next.status)) return;
  heard.set(key, next);
  for (const listener of [...(listeners.get(key) ?? [])]) listener();
}

/** What a desktop offers for dictation, as last heard in this run of the app; null before anything was. */
export function desktopSpeechNow(target: DesktopTarget): Heard | null {
  return heard.get(keyOf(speechTarget(target))) ?? null;
}

/** Hear each change to what a desktop offers for dictation, while the returned stop is not called. */
export function onDesktopSpeech(target: DesktopTarget, listener: () => void): () => void {
  const key = keyOf(speechTarget(target));
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(key) === set) listeners.delete(key);
  };
}

/**
 * Follow what a desktop offers for dictation: read now, again on each
 * `speech.changed`, and again when its connection comes back, since a change
 * said while it was down is not replayed. One follow per desktop however many
 * screens ask; the last stop ends it. A desktop that cannot be reached keeps
 * what was last heard of it.
 */
export function watchDesktopSpeech(target: DesktopTarget): () => void {
  const studio = speechTarget(target);
  const key = keyOf(studio);
  const running = watches.get(key);
  if (running) {
    running.count++;
    return release(key);
  }
  let stopped = false;
  let stopTopic: (() => void) | null = null;
  const read = () => {
    void desktopStudio(studio)
      .then(async (client) => {
        if (stopped) return;
        if (!speechServed(client.welcome)) {
          publish(key, { served: false, status: null });
          return;
        }
        if (!stopTopic && studioGrantAllowsTopic(client.welcome.grant, "speech.changed"))
          stopTopic = client.subscribe("speech.changed", {}, {
            onPayload: (status) => {
              if (!stopped) publish(key, { served: true, status });
            },
          });
        const status = await client.rpc["speech.status"]({});
        if (!stopped) publish(key, { served: true, status });
      })
      .catch(() => undefined);
  };
  read();
  const stopBack = onDesktopStudioBack(studio, read);
  watches.set(key, {
    count: 1,
    stop: () => {
      stopped = true;
      stopBack();
      stopTopic?.();
    },
  });
  return release(key);
}

function release(key: string): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const watch = watches.get(key);
    if (!watch) return;
    watch.count--;
    if (watch.count > 0) return;
    watches.delete(key);
    watch.stop();
  };
}

// ── Asking a desktop to transcribe ──────────────────────────────────────────

/** Why a desktop did not take or write out a recording: the Studio's code, and words for the person. */
export class DesktopSpeechError extends Error {
  constructor(
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

/** How long a tap waits to hear that the desktop can transcribe before it says the desktop did not answer. */
export const SPEECH_READY_MS = 8_000;

/**
 * Whether a desktop can transcribe now: reached within `SPEECH_READY_MS`,
 * serving speech to this pairing, with a provider to use. What it says is
 * kept, for the composer's next tap and for Settings.
 */
export async function desktopSpeechReady(
  target: DesktopTarget,
  name: string,
  waitMs: number = SPEECH_READY_MS,
): Promise<{ ok: true } | { ok: false; title: string; message: string }> {
  const studio = speechTarget(target);
  const words = copy.phone.dictation.machineDictation;
  const unreachable = { ok: false as const, title: words.didNotAnswer(name), message: words.nothingWasRecorded(name) };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<typeof unreachable>((resolve) => {
    timer = setTimeout(() => resolve(unreachable), waitMs);
  });
  const asked = (async () => {
    const client = await desktopStudio(studio);
    if (client.state !== "open") await opened(studio, client);
    if (!speechServed(client.welcome)) {
      publish(keyOf(studio), { served: false, status: null });
      const refusal = speechRefusal(name, false, null);
      return refusal ? { ok: false as const, ...refusal } : unreachable;
    }
    const status = await client.rpc["speech.status"]({});
    publish(keyOf(studio), { served: true, status });
    const refusal = speechRefusal(name, true, status);
    return refusal ? { ok: false as const, ...refusal } : { ok: true as const };
  })().catch(() => unreachable);
  try {
    return await Promise.race([asked, late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Settles once a client that is reconnecting is open again; never, if it does not come back. */
function opened(target: DesktopTarget, client: StudioClient): Promise<void> {
  return new Promise((resolve) => {
    if (client.state === "open") {
      resolve();
      return;
    }
    const stop = watchDesktopStudio(target, (state) => {
      if (state !== "open") return;
      stop();
      resolve();
    });
    client.wake();
  });
}

/** One piece of a file on the phone, read as base64. */
export type ReadPiece = (offset: number, length: number) => Promise<string>;

/**
 * Stage a recording on the desktop: `uploads.begin` as `purpose: 'audio'`,
 * then the file in pieces of at most 512 KB, each read from the file as it
 * goes, so that no more than one piece is held. Answers the upload's id.
 */
export async function stageRecording(client: StudioClient, byteLength: number, readPiece: ReadPiece): Promise<string> {
  try {
    const { uploadId, chunkBytes } = await client.request("uploads.begin", {
      mediaType: STUDIO_SPEECH_AUDIO.mediaType,
      byteLength,
      purpose: "audio",
    });
    for (const piece of uploadPieces(byteLength, chunkBytes)) {
      const dataBase64 = await readPiece(piece.offset, piece.length);
      await client.request("uploads.append", { uploadId, offset: piece.offset, dataBase64 });
    }
    return uploadId;
  } catch (error) {
    throw speechError(error);
  }
}

/** Turn a staged recording into text on the desktop, with the draft around the cursor for its polish. */
export async function transcribeRecording(
  client: StudioClient,
  input: { uploadId: string; commandId: string; context?: { before?: string; after?: string } },
): Promise<string> {
  try {
    const answer = await client.rpc["speech.transcribe"]({
      commandId: input.commandId,
      uploadId: input.uploadId,
      ...(input.context ? { context: input.context } : {}),
    });
    return answer.text;
  } catch (error) {
    throw speechError(error);
  }
}

/** A failed ask as a `DesktopSpeechError`, keeping the Studio's code and its words. */
export function speechError(error: unknown): DesktopSpeechError {
  if (error instanceof DesktopSpeechError) return error;
  if (error instanceof StudioError) return new DesktopSpeechError(error.code, error.message);
  return new DesktopSpeechError(null, error instanceof Error && error.message ? error.message : copy.phone.dictation.machineDictation.theDesktopDidNotAnswer);
}

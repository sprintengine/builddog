// Dictation through a paired desktop, for one composer: record, stop, send
// the recording to the desktop, and put the text that comes back in the draft.
// Kept free of React and of the native recorder, which come in as `deps`, so
// that the regression suite drives the same steps that the composer does.
//
// One tap records, through the pauses in a message, for up to ten minutes
// (`DICTATION_LIMIT_MS`, as the phone's own recogniser). The next tap stops,
// and the recording goes to the desktop; there are no words while it records,
// because a desktop answers once, with the whole text. While the desktop
// works the button shows it, and the box stays the person's to type in: the
// text lands after whatever they typed.
//
// A send made while it records or while the desktop works waits for the text
// and carries it, as a send made mid-sentence does with the phone's
// recogniser. A recording that the desktop did not write out is kept, with its
// upload, and the next tap of the microphone tries it again under a new
// command id, staging it again only if the desktop no longer holds it.
//
// It never falls back to the phone's recogniser. A desktop that cannot be
// reached, or has no provider, is said in a toast, and nothing else happens.

import { DICTATION_LIMIT_MS } from "./dictationLogic";
import { SHORTEST_RECORDING_MS, nextLevels, meterLevel } from "./machineDictationLogic";
import { copy } from "../../../../src/shared/copy";

export type MachineDictationState = "idle" | "starting" | "listening" | "transcribing";

/** A recording on the phone, as dictation sends it: a WAV file of 16 kHz, mono, 16-bit PCM. */
export type MachineRecording = { uri: string; byteLength: number; durationMs: number };

/** A failure the desktop or the connection answered: the Studio's code, when there is one, and words for the person. */
export type MachineFailure = { code: string | null; message: string };

/** The desktop that a composer dictates through. */
export type MachineLink = {
  /** Which desktop: an upload staged on one is good only there. */
  key: string;
  /** Its name, as the person knows it. */
  name: string;
  /** Whether it can transcribe now, or why not, in a toast's words. */
  ready(): Promise<{ ok: true } | { ok: false; title: string; message: string }>;
  /** Stage the recording there; answers the upload's id. Throws a `MachineFailure`. */
  stage(recording: MachineRecording): Promise<string>;
  /** Turn a staged recording into text there. Throws a `MachineFailure`. */
  transcribe(input: { uploadId: string; commandId: string; context?: { before?: string; after?: string } }): Promise<string>;
  /** Give back an upload that will not be spent. */
  discard(uploadId: string): void;
};

export type MachineRecorder = {
  /** Ask for the microphone; true when it may be used. */
  allow(): Promise<boolean>;
  start(): Promise<void>;
  /** Stop, and answer the recording's file, or null when there is none. */
  stop(): Promise<string | null>;
  cancel(): Promise<void>;
  /** The voice's loudness now, in dBFS. */
  level(): number;
};

export type MachineDictationDeps = {
  recorder: MachineRecorder;
  /** The recording at a file as dictation sends it, written again where it must be; null when it holds no audio. */
  prepare(uri: string): Promise<MachineRecording | null>;
  /** Delete a recording's file. */
  remove(uri: string): void;
  /** The desktop that the composer's chat runs on now, or null when there is none. */
  link(): MachineLink | null;
  /** Take the phone's one microphone from any other composer, and give it back. */
  claim(): void;
  release(): void;
  /** The draft around where the words will land, read when the recording is sent. */
  context(): { before?: string; after?: string } | undefined;
  newCommandId(): string;
  /** The text that a recording came to, for the draft. */
  onText(text: string): void;
  /** The state changed; `snapshot()` says how it stands. */
  onChange(): void;
  /** A problem said in a toast. */
  toast(problem: { title: string; message?: string; tone: "warn" | "error" }): void;
  /** A problem said on the composer's own line, as the phone's recogniser says its own. */
  line(message: string, tone: "quiet" | "error", needsSettings?: boolean): void;
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  limitMs?: number;
  levelEveryMs?: number;
};

export type MachineSnapshot = {
  state: MachineDictationState;
  /** When the recording began, while it records. */
  startedAt: number | null;
  /** A recording that was not written out waits, and the next tap tries it again. */
  retry: boolean;
};

type Kept = { recording: MachineRecording; link: MachineLink; uploadId: string | null };

/** What a recording that was stopped is waiting to be written out for: the draft, or a send. */
type Job = { into: "draft" | "send"; waiters: ((words: string[] | null) => void)[] };

const LEVEL_EVERY_MS = 100;

export function createMachineDictation(deps: MachineDictationDeps) {
  const words = copy.phone.dictation.machineDictation;
  const limitMs = deps.limitMs ?? DICTATION_LIMIT_MS;
  const levelEveryMs = deps.levelEveryMs ?? LEVEL_EVERY_MS;
  let state: MachineDictationState = "idle";
  let startedAt: number | null = null;
  let levels: number[] = [];
  const levelListeners = new Set<() => void>();
  // Bumped by every start, cancel and dispose: work that began before goes on
  // only if nothing has happened since.
  let attempt = 0;
  let recordingLink: MachineLink | null = null;
  let ready: ReturnType<MachineLink["ready"]> | null = null;
  let limitTimer: unknown = null;
  let levelTimer: unknown = null;
  let job: Job | null = null;
  let kept: Kept | null = null;

  const set = (next: MachineDictationState) => {
    state = next;
    if (next !== "listening") {
      startedAt = null;
      levels = [];
    }
    deps.onChange();
  };

  const clearTimers = () => {
    if (limitTimer !== null) deps.clearTimeout(limitTimer);
    if (levelTimer !== null) deps.clearTimeout(levelTimer);
    limitTimer = null;
    levelTimer = null;
  };

  const sampleLevel = (run: number) => {
    levelTimer = deps.setTimeout(() => {
      levelTimer = null;
      if (run !== attempt || state !== "listening") return;
      let db = -160;
      try {
        db = deps.recorder.level();
      } catch {
        // The meter rests; the recording goes on.
      }
      levels = nextLevels(levels, meterLevel(db));
      for (const listener of [...levelListeners]) listener();
      sampleLevel(run);
    }, levelEveryMs);
  };

  const forget = (entry: Kept | null) => {
    if (!entry) return;
    if (entry.uploadId) entry.link.discard(entry.uploadId);
    deps.remove(entry.recording.uri);
  };

  /** The job is done: its text goes to the send waiting on it, or to the draft. */
  const deliver = (current: Job, text: string) => {
    const said = text.trim();
    set("idle");
    if (current.into === "send") {
      for (const waiter of current.waiters.splice(0)) waiter(said ? [said] : []);
      return;
    }
    if (said) deps.onText(said);
    else deps.line(copy.phone.dictation.dictationLogic.didntCatchThatTapThe, "quiet");
  };

  /** The job failed: a send waiting on it is called off, and the toast says why. */
  const fail = (current: Job, problem: { title: string; message?: string }) => {
    set("idle");
    deps.toast({ ...problem, tone: "error" });
    for (const waiter of current.waiters.splice(0)) waiter(null);
  };

  /** Call off a start, or a recording, with nothing sent. */
  const abandon = () => {
    attempt++;
    clearTimers();
    void deps.recorder.cancel().catch(() => undefined);
    deps.release();
    recordingLink = null;
    ready = null;
    set("idle");
  };

  /** Stage the recording where it is not staged, transcribe it, and hand the text on. */
  const send = async (entry: Kept, current: Job, run: number) => {
    const transcribe = async () => {
      if (!entry.uploadId) entry.uploadId = await entry.link.stage(entry.recording);
      return entry.link.transcribe({ uploadId: entry.uploadId, commandId: deps.newCommandId(), context: deps.context() });
    };
    try {
      let text: string;
      try {
        text = await transcribe();
      } catch (error) {
        // The desktop no longer holds the upload (it waits only so long, and a
        // closed connection's for a minute): stage it again, once.
        const code = (error as MachineFailure | null)?.code;
        if (!entry.uploadId || (code !== "not_found" && code !== "invalid_params")) throw error;
        entry.uploadId = null;
        text = await transcribe();
      }
      if (run !== attempt) {
        forget(entry);
        return;
      }
      deps.remove(entry.recording.uri);
      job = null;
      deliver(current, text);
    } catch (error) {
      // The composer went: a recording on its way is let go of when its answer comes.
      if (run !== attempt) {
        forget(entry);
        return;
      }
      kept = entry;
      job = null;
      const reason = (error as MachineFailure | null)?.message || words.theDesktopDidNotAnswer;
      fail(
        current,
        current.into === "send"
          ? { title: words.notSent, message: words.notWrittenOutThenSend(entry.link.name, reason) }
          : { title: words.notWrittenOut(entry.link.name), message: words.tapToTryAgain(reason) },
      );
    }
  };

  const start = async () => {
    const link = deps.link();
    // The chat's desktop is not known yet: said, and nothing is recorded.
    if (!link) {
      deps.toast({ title: words.theDesktopDidNotAnswer, tone: "warn" });
      return;
    }
    forget(kept);
    kept = null;
    const run = ++attempt;
    deps.claim();
    set("starting");
    const allowed = await deps.recorder.allow().catch(() => false);
    if (run !== attempt) return;
    if (!allowed) {
      deps.line(copy.phone.dictation.dictationLogic.allowTheMicrophone, "error", true);
      abandon();
      return;
    }
    // Asked while the recorder starts, so the tap is not kept waiting on the network.
    const asking = link.ready().catch(() => ({
      ok: false as const,
      title: words.didNotAnswer(link.name),
      message: words.nothingWasRecorded(link.name),
    }));
    try {
      await deps.recorder.start();
    } catch {
      if (run !== attempt) return;
      deps.line(copy.phone.dictation.dictationLogic.theMicrophoneIsInUse, "error");
      abandon();
      return;
    }
    if (run !== attempt) {
      void deps.recorder.cancel().catch(() => undefined);
      return;
    }
    recordingLink = link;
    ready = asking;
    startedAt = deps.now();
    levels = [];
    set("listening");
    limitTimer = deps.setTimeout(() => {
      limitTimer = null;
      if (run === attempt && state === "listening") void finishRecording("draft");
    }, limitMs);
    sampleLevel(run);
    void asking.then((answer) => {
      if (answer.ok || run !== attempt || state !== "listening") return;
      abandon();
      deps.toast({ title: answer.title, message: answer.message, tone: "warn" });
    });
  };

  /** Stop recording and send what was recorded; for a send, resolves to the words it carries. */
  const finishRecording = (into: Job["into"]): Promise<string[] | null> => {
    const run = attempt;
    const link = recordingLink;
    const asking = ready;
    recordingLink = null;
    ready = null;
    clearTimers();
    const current: Job = { into, waiters: [] };
    job = current;
    const answer = new Promise<string[] | null>((resolve) => current.waiters.push(resolve));
    set("transcribing");
    void (async () => {
      const uri = await deps.recorder.stop().catch(() => null);
      deps.release();
      const able = asking ? await asking : null;
      if (run !== attempt) {
        if (uri) deps.remove(uri);
        return;
      }
      if (!link || !able || !able.ok) {
        if (uri) deps.remove(uri);
        job = null;
        if (able && !able.ok) {
          set("idle");
          deps.toast({ title: able.title, message: able.message, tone: "warn" });
          for (const waiter of current.waiters.splice(0)) waiter(into === "send" ? null : []);
        } else deliver(current, "");
        return;
      }
      const recording = uri ? await deps.prepare(uri).catch(() => null) : null;
      if (run !== attempt) {
        if (recording) deps.remove(recording.uri);
        else if (uri) deps.remove(uri);
        return;
      }
      if (!recording || recording.durationMs < SHORTEST_RECORDING_MS) {
        if (recording) deps.remove(recording.uri);
        else if (uri) deps.remove(uri);
        job = null;
        deliver(current, "");
        return;
      }
      await send({ recording, link, uploadId: null }, current, run);
    })();
    return answer;
  };

  /** Try a kept recording again, on the composer's desktop now. */
  const retry = () => {
    const entry = kept;
    const link = deps.link();
    if (!entry || !link) return;
    kept = null;
    // The composer's chat is on another desktop now: the upload stays where it was staged.
    if (entry.link.key !== link.key) {
      if (entry.uploadId) entry.link.discard(entry.uploadId);
      entry.uploadId = null;
    }
    entry.link = link;
    const run = ++attempt;
    const current: Job = { into: "draft", waiters: [] };
    job = current;
    set("transcribing");
    void send(entry, current, run);
  };

  return {
    snapshot(): MachineSnapshot {
      return { state, startedAt, retry: kept !== null };
    },
    /** The meter's latest levels, from 0 to 1, oldest first. */
    levels(): readonly number[] {
      return levels;
    },
    /** Hear each new level while it records, until the returned stop is called. */
    onLevel(listener: () => void): () => void {
      levelListeners.add(listener);
      return () => {
        levelListeners.delete(listener);
      };
    },
    /** A tap of the microphone. */
    toggle(): void {
      if (state === "idle") {
        if (kept) retry();
        else void start();
      } else if (state === "starting") abandon();
      else if (state === "listening") void finishRecording("draft");
    },
    /** Stop recording and keep what was said: the text goes to the draft. */
    stop(): void {
      if (state === "starting") abandon();
      else if (state === "listening") void finishRecording("draft");
    },
    /**
     * Ends the dictation for a send, and resolves to the words the send
     * carries: what the recording came to, once the desktop has written it
     * out, however long that takes. Resolves to null when the send should not
     * go: the desktop did not write it out (the recording is kept for another
     * try), or the composer went.
     */
    finishForSend(): Promise<string[] | null> {
      if (state === "listening") return finishRecording("send");
      if (state === "transcribing" && job) {
        const current = job;
        current.into = "send";
        return new Promise((resolve) => current.waiters.push(resolve));
      }
      if (state === "starting") abandon();
      return Promise.resolve([]);
    },
    /** Let go of a kept recording: the composer no longer dictates through a desktop. */
    forgetKept(): void {
      if (!kept) return;
      forget(kept);
      kept = null;
      deps.onChange();
    },
    /**
     * The composer went: nothing more reaches it, and nothing is kept. A tap
     * after it starts afresh, so a composer mounted again works as new.
     */
    dispose(): void {
      const wasRecording = state === "starting" || state === "listening";
      attempt++;
      clearTimers();
      if (wasRecording) {
        void deps.recorder.cancel().catch(() => undefined);
        deps.release();
      }
      for (const waiter of job?.waiters.splice(0) ?? []) waiter(null);
      job = null;
      forget(kept);
      kept = null;
      levelListeners.clear();
    },
  };
}

export type MachineDictation = ReturnType<typeof createMachineDictation>;

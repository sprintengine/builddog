import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  desktopSpeechReady,
  speechError,
  speechTarget,
  stageRecording,
  transcribeRecording,
} from "../../api/desktopSpeech";
import { desktopStudio, type DesktopTarget } from "../../api/desktopStudio";
import { useToast } from "../../components/Toast";
import { createMachineDictation, type MachineDictation, type MachineLink, type MachineSnapshot } from "./machineDictation";
import { dictationContext } from "./machineDictationLogic";
import { claimDictationMicrophone, releaseDictationMicrophone } from "./useDictation";
import { prepareRecording, readRecordingPiece, removeRecording, voiceRecorder, voiceRecorderPresent } from "./voiceRecorder";
import { copy } from "../../../../src/shared/copy";

/** The desktop that a composer's chat runs on, by its pairing and its name. */
export type DictationDesktop = DesktopTarget & { desktopName: string };

function commandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** What a composer reads of the meter while it records: the latest levels, and when to read them again. */
export type DictationMeter = {
  startedAt: number;
  levels(): readonly number[];
  subscribe(listener: () => void): () => void;
};

function linkTo(desktop: DictationDesktop): MachineLink {
  const studio = speechTarget(desktop);
  const client = () => desktopStudio(studio).catch((error: unknown) => Promise.reject(speechError(error)));
  return {
    key: `${studio.baseUrl}\n${studio.deviceToken}`,
    name: desktop.desktopName,
    ready: () => desktopSpeechReady(studio, desktop.desktopName),
    stage: async (recording) => stageRecording(await client(), recording.byteLength, readRecordingPiece(recording.uri)),
    transcribe: async (input) => transcribeRecording(await client(), input),
    discard: (uploadId) => {
      void client()
        .then((reached) => reached.rpc["uploads.discard"]({ uploadIds: [uploadId] }))
        .catch(() => undefined);
    },
  };
}

/**
 * Dictation through the desktop that a composer's chat runs on: the steps are
 * `machineDictation.ts`'s, wired here to the app's recorder, the desktop's
 * Studio, the toast and the composer's draft. The meter is read by the
 * microphone itself (`meter`), so the screen is not drawn again ten times a
 * second while it records.
 */
export function useMachineDictation(
  desktop: DictationDesktop | null,
  onText: (text: string) => void,
  draft: () => string,
) {
  const toast = useToast();
  const latest = useRef({ desktop, onText, draft, toast });
  latest.current = { desktop, onText, draft, toast };
  const [snapshot, setSnapshot] = useState<MachineSnapshot>({ state: "idle", startedAt: null, retry: false });
  const [error, setError] = useState<{ message: string; tone: "quiet" | "error"; needsSettings: boolean } | null>(null);
  const owner = useRef({ yield: () => {} }).current;
  const machine = useRef<MachineDictation | null>(null);
  // The link to a desktop is made again only when the desktop changes.
  const link = useRef<{ key: string; link: MachineLink } | null>(null);

  if (!machine.current) {
    machine.current = createMachineDictation({
      recorder: voiceRecorder,
      prepare: prepareRecording,
      remove: removeRecording,
      link: () => {
        const current = latest.current.desktop;
        if (!current) return null;
        const key = `${current.baseUrl}\n${current.deviceToken}\n${current.desktopName}`;
        if (link.current?.key !== key) link.current = { key, link: linkTo(current) };
        return link.current.link;
      },
      claim: () => claimDictationMicrophone(owner),
      release: () => releaseDictationMicrophone(owner),
      context: () => dictationContext(latest.current.draft()),
      newCommandId: commandId,
      onText: (text) => latest.current.onText(text),
      onChange: () => setSnapshot(machine.current!.snapshot()),
      toast: ({ title, message, tone }) => latest.current.toast.show({ title, ...(message ? { message } : {}), tone }),
      line: (message, tone, needsSettings = false) => setError({ message, tone, needsSettings }),
      now: () => Date.now(),
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
  }
  const dictation = machine.current;
  // Another composer took the microphone: what was recorded goes to this draft.
  owner.yield = () => dictation.stop();

  useEffect(() => () => dictation.dispose(), [dictation]);

  // A line about the last attempt clears after a few seconds, as the phone's own does.
  // One with a way to Settings stays: it has something to press.
  useEffect(() => {
    if (!error || error.needsSettings) return;
    const timer = setTimeout(() => setError(null), 6_000);
    return () => clearTimeout(timer);
  }, [error]);

  const toggle = useCallback(() => {
    setError(null);
    if (snapshot.state === "idle" && !snapshot.retry && !voiceRecorderPresent) {
      const words = copy.phone.dictation.machineDictation;
      latest.current.toast.show({ title: words.cannotRecord, message: words.updateTheApp, tone: "warn" });
      return;
    }
    dictation.toggle();
  }, [dictation, snapshot.retry, snapshot.state]);

  const startedAt = snapshot.state === "listening" ? snapshot.startedAt : null;
  const meter = useMemo<DictationMeter | null>(
    () =>
      startedAt === null
        ? null
        : { startedAt, levels: () => dictation.levels(), subscribe: (listener) => dictation.onLevel(listener) },
    [dictation, startedAt],
  );

  return {
    state: snapshot.state,
    retry: snapshot.retry,
    meter,
    error: error?.message ?? null,
    errorTone: error?.tone ?? ("error" as const),
    needsSettings: error?.needsSettings ?? false,
    source: desktop ? copy.phone.dictation.machineDictation.onDesktop(desktop.desktopName) : null,
    toggle,
    stop: dictation.stop,
    finishForSend: dictation.finishForSend,
    forgetKept: dictation.forgetKept,
    dismissError: () => setError(null),
  };
}

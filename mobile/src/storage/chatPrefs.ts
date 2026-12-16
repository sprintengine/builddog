import { useEffect, useState } from "react";
import { File, Paths } from "expo-file-system";

import { readDictationChoice, type DictationChoice } from "../features/dictation/machineDictationLogic";

// How this phone draws every chat's composer, remembered across chats and
// launches as the desktop remembers its own (owner, 2026-12-03): whether the
// pills above it are shown, whether its tray is minimised to one line, and
// where its microphone sends the voice (on this phone, or on the chat's
// desktop; null until the person chooses).
// One small file; a read that fails is the default, and a write that fails
// costs only the memory.

export type ChatPrefs = { pillsShown: boolean; trayMinimised: boolean; dictation: DictationChoice };

const DEFAULTS: ChatPrefs = { pillsShown: true, trayMinimised: false, dictation: null };
const file = () => new File(Paths.document, "chat-prefs.json");
let prefs: ChatPrefs = DEFAULTS;
let loaded = false;
// A choice made before the file was read wins over what the file says.
let chosen = false;
const listeners = new Set<(value: ChatPrefs) => void>();

function publish(next: ChatPrefs, write: boolean): void {
  prefs = next;
  if (write) chosen = true;
  for (const listener of listeners) listener(next);
  if (!write) return;
  try {
    file().write(JSON.stringify(next));
  } catch {
    // Only the memory is lost.
  }
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const stored = file();
    if (!stored.exists) return;
    void stored.text().then(
      (text) => {
        if (chosen) return;
        const parsed = JSON.parse(text) as Partial<Record<keyof ChatPrefs, unknown>>;
        publish(
          {
            pillsShown: typeof parsed.pillsShown === "boolean" ? parsed.pillsShown : DEFAULTS.pillsShown,
            trayMinimised: typeof parsed.trayMinimised === "boolean" ? parsed.trayMinimised : DEFAULTS.trayMinimised,
            dictation: readDictationChoice(parsed.dictation),
          },
          false,
        );
      },
      () => undefined,
    );
  } catch {
    // The defaults, as a new phone has.
  }
}

/** One of the composer's remembered choices, and the switch for it. */
export function useChatPref<Key extends keyof ChatPrefs>(key: Key): [ChatPrefs[Key], (value: ChatPrefs[Key]) => void] {
  const [value, setValue] = useState(prefs[key]);
  useEffect(() => {
    load();
    const listener = (next: ChatPrefs) => setValue(next[key]);
    listeners.add(listener);
    setValue(prefs[key]);
    return () => {
      listeners.delete(listener);
    };
  }, [key]);
  return [value, (next) => publish({ ...prefs, [key]: next }, true)];
}

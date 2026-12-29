import { AppState } from "react-native";
import { File, Paths } from "expo-file-system";

import {
  normalizeDrafts,
  withDraft,
  type ComposerDrafts,
} from "../features/conversations/composerDrafts";

// Every chat's unsent draft (`composerDrafts.ts`), in one small file. Read
// once per run, then answered from memory, so a chat opened again finds its
// draft in the box on its first draw. Typing writes 300ms after the last
// keystroke, and going to the background writes at once, so the app being
// closed from the switcher keeps what was typed. A read that fails is no
// drafts and a write that fails costs only the draft: neither stops the chat.

const file = () => new File(Paths.document, "composer-drafts.json");
const WRITE_AFTER_MS = 300;

let drafts: ComposerDrafts | null = null;
let loading: Promise<ComposerDrafts> | null = null;
/** What was saved before the file was read. It is newer than the file, and the file's other chats are kept beside it. */
const early = new Map<string, string>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let backgroundWatch: { remove(): void } | null = null;
const listeners = new Set<() => void>();
/** The boxes that are open on a chat's draft: each holds the draft itself, and saves it as it changes. */
const boxes = new Map<string, Set<(change: (draft: string) => string) => void>>();

/** Told each time a draft changes, or once they have been read. */
export function subscribeComposerDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const tell = () => {
  for (const listener of [...listeners]) listener();
};

/** A message box that is open on a chat's draft. A change made elsewhere (`changeComposerDraft`) goes through it. */
export function holdComposerDraft(key: string, change: (change: (draft: string) => string) => void): () => void {
  const held = boxes.get(key) ?? new Set();
  boxes.set(key, held.add(change));
  return () => {
    held.delete(change);
    if (!held.size && boxes.get(key) === held) boxes.delete(key);
  };
}

/** Changes a chat's draft from outside its message box, whether or not the box is open. */
export async function changeComposerDraft(key: string, change: (draft: string) => string): Promise<void> {
  await loadComposerDrafts();
  const held = boxes.get(key);
  if (held?.size) for (const box of [...held]) box(change);
  else saveComposerDraft(key, change(peekComposerDraft(key) ?? ""));
}

function write() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  if (!drafts) return;
  try {
    file().write(JSON.stringify(drafts));
  } catch {
    // A full disk costs the draft, never the chat.
  }
}

/** Reads the drafts from disk, once per run. */
export function loadComposerDrafts(): Promise<ComposerDrafts> {
  if (drafts) return Promise.resolve(drafts);
  loading ??= (async () => {
    let read: ComposerDrafts = {};
    try {
      const stored = file();
      if (stored.exists) read = normalizeDrafts(JSON.parse(await stored.text()), Date.now());
    } catch {
      read = {};
    }
    drafts = read;
    const typed = [...early];
    early.clear();
    for (const [key, text] of typed) saveComposerDraft(key, text);
    tell();
    return drafts;
  })();
  return loading;
}

/** The chat's draft if the drafts have been read; undefined while they have not. */
export function peekComposerDraft(key: string): string | undefined {
  return drafts ? (drafts[key]?.text ?? "") : early.get(key);
}

/** Keeps `text` as the chat's draft; an empty box forgets it. */
export function saveComposerDraft(key: string, text: string) {
  if (!drafts) {
    early.set(key, text);
    void loadComposerDrafts();
    return;
  }
  const next = withDraft(drafts, key, text, Date.now());
  if (next === drafts) return;
  drafts = next;
  tell();
  backgroundWatch ??= AppState.addEventListener("change", (state) => {
    if (state !== "active" && writeTimer) write();
  });
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(write, WRITE_AFTER_MS);
}

/** Writes a draft still waiting for its keystrokes to settle, as a chat closes. */
export function flushComposerDrafts() {
  if (writeTimer) write();
}

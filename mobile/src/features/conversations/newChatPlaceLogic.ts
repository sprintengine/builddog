// What New last read on each desktop, so that it opens whole on its first
// frame and reads the desktop again behind it: the desktop's CLIs and their
// models, each place's project hue, folder, checkout and whether it is a
// repository, and where each project's Worktree switch was left. Without it
// New filled in piece by piece every time that it opened: the model chip
// moved from the desktop's default to the last pick, the hue arrived, and the
// Worktree switch turned off. No react-native import, so `node --test` can pin
// every rule here.

import type { WorkspaceCheckout } from "../../api/tailnetWorkspaces";
import type { CliRuntime } from "./launchLogic";

/** What New knows about one place on a desktop: a project, a folder, or no project. */
export interface NewChatPlaceFacts {
  hue: number | null;
  folderPath: string | null;
  checkout: WorkspaceCheckout | null;
  /** Whether the folder is a git repository; null until the checkout read says. */
  git: boolean | null;
}

export interface NewChatPlaces {
  /** By desktop. */
  runtimes: Record<string, CliRuntime[]>;
  /** By `${deviceId}\n${newChatStartKey(start)}`. */
  places: Record<string, NewChatPlaceFacts>;
  /** By `${deviceId}\n${folderPath}`. */
  worktrees: Record<string, boolean>;
}

export const NO_PLACE_FACTS: NewChatPlaceFacts = { hue: null, folderPath: null, checkout: null, git: null };

/** How many entries of one kind are kept, the oldest going first. */
export const MOST_NEW_CHAT_PLACES = 40;

export function emptyNewChatPlaces(): NewChatPlaces {
  return { runtimes: {}, places: {}, worktrees: {} };
}

/** The key that a project's Worktree switch is kept under on a desktop. */
export function newChatWorktreeKey(deviceId: string, folderPath: string): string {
  return `${deviceId}\n${folderPath}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

function readCheckout(value: unknown): WorkspaceCheckout | null {
  if (!isRecord(value)) return null;
  return {
    branch: stringOrNull(value.branch),
    worktree: stringOrNull(value.worktree),
    mainBranch: stringOrNull(value.mainBranch),
  };
}

function readPlace(value: unknown): NewChatPlaceFacts | null {
  if (!isRecord(value)) return null;
  return {
    hue: typeof value.hue === "number" && Number.isFinite(value.hue) ? value.hue : null,
    folderPath: stringOrNull(value.folderPath),
    checkout: readCheckout(value.checkout),
    git: typeof value.git === "boolean" ? value.git : null,
  };
}

function readRuntimes(value: unknown): CliRuntime[] | null {
  if (!Array.isArray(value)) return null;
  const runtimes = value.filter(
    (entry): entry is CliRuntime =>
      isRecord(entry) &&
      typeof entry.id === "string" &&
      typeof entry.displayName === "string" &&
      Array.isArray(entry.models),
  );
  return runtimes.length > 0 ? runtimes : null;
}

function readEach<T>(value: unknown, read: (entry: unknown) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isRecord(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    const kept = read(entry);
    if (kept !== null) out[key] = kept;
  }
  return out;
}

/** What was stored, with anything that is not an entry dropped. */
export function normalizeNewChatPlaces(raw: unknown): NewChatPlaces {
  if (!isRecord(raw)) return emptyNewChatPlaces();
  return {
    runtimes: readEach(raw.runtimes, readRuntimes),
    places: readEach(raw.places, readPlace),
    worktrees: readEach(raw.worktrees, (entry) => (typeof entry === "boolean" ? entry : null)),
  };
}

/** One entry set as the newest of its kind, with the oldest past the bound let go. */
export function newChatPlacesWith<Kind extends keyof NewChatPlaces>(
  held: NewChatPlaces,
  kind: Kind,
  key: string,
  value: NewChatPlaces[Kind][string],
): NewChatPlaces {
  const entries = Object.entries(held[kind]).filter(([existing]) => existing !== key);
  entries.push([key, value]);
  return { ...held, [kind]: Object.fromEntries(entries.slice(-MOST_NEW_CHAT_PLACES)) };
}

/** What is kept for the desktops listed, and nothing for any other. */
export function newChatPlacesFor(held: NewChatPlaces, deviceIds: readonly string[]): NewChatPlaces {
  const listed = new Set(deviceIds);
  const onListed = (key: string) => listed.has(key.slice(0, Math.max(0, key.indexOf("\n"))));
  const keep = <T>(entries: Record<string, T>, test: (key: string) => boolean) =>
    Object.fromEntries(Object.entries(entries).filter(([key]) => test(key)));
  return {
    runtimes: keep(held.runtimes, (key) => listed.has(key)),
    places: keep(held.places, onListed),
    worktrees: keep(held.worktrees, onListed),
  };
}

/** What a phone just started holds, joined to what it read off its disk: what it holds is newer. */
export function newChatPlacesJoined(stored: NewChatPlaces, held: NewChatPlaces): NewChatPlaces {
  return {
    runtimes: { ...stored.runtimes, ...held.runtimes },
    places: { ...stored.places, ...held.places },
    worktrees: { ...stored.worktrees, ...held.worktrees },
  };
}

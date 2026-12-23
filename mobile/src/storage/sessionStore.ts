import { isLinkId } from "../../../packages/studio-protocol/src/chat-link";
import { MobileSession } from "../api/types";
import {
  readChatGrouping,
  readChatLineDetail,
  readChatRowStyle,
  type ChatGrouping,
  type ChatLineDetail,
  type ChatRowStyle,
} from "../features/conversations/chatGrouping";
import { readFollowUpBehavior, type FollowUpBehavior } from "../features/conversations/followUp";
import type { ThemePreference } from "../theme/ThemeProvider";
import { copy } from "../../../src/shared/copy";

export interface SessionStorageAdapter {
  isAvailable(): Promise<boolean>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

// The `multicode.mobile.*` prefix of the storage keys is invisible: nothing
// renders a storage key, so it is not the product naming itself at anyone.
// Renaming it would cost a key that every session, pairing and star depends on,
// and buy nothing.
// v3: the list holds tailnet pairings only.
export const sessionListKey = "multicode.mobile.sessions.v3";
const themePreferenceKey = "multicode.mobile.theme.v1";
// Settings → Appearance → Agent characters, beside the theme it sits under.
const agentCharactersKey = "multicode.mobile.agentCharacters.v1";
// What the chat list and the bell persist, and the only things they do: when
// this phone last opened each chat, which is the half of "finished while you
// were away" the desktop cannot know, and which can-wait notices have been
// read. Everything else on those screens is derived from state the phone
// already holds.
//
// The opened-at key keeps its `threadsOpened` name. It holds the chats' own
// entries (`chat:<device>:<agent>`, see `chatOpenedKey`), and the 200-entry cap
// drops the oldest as chats are opened.
const chatsOpenedKey = "multicode.mobile.threadsOpened.v1";
const noticesReadKey = "multicode.mobile.noticesRead.v1";
// How Home groups its chats: "recent", "project", "date" or "connection".
const chatGroupingKey = "multicode.mobile.chatGrouping.v1";
const followUpBehaviorKey = "multicode.mobile.followUpBehavior.v1";
// How each chat on Home is drawn: "full" (two lines) or "line" (one), and
// what a one-line row shows before its title.
const chatRowStyleKey = "multicode.mobile.chatRowStyle.v1";
const chatLineDetailKey = "multicode.mobile.chatLineDetail.v1";

export interface StoredSessionList {
  schemaVersion: 3;
  sessions: MobileSession[];
  activeDeviceId: string | null;
  /**
   * The environment ids of the desktops that the person removed on this
   * phone, so that the places pass does not pair the phone with them again
   * through an introduction (`runPlacesPass`). The list never names a desktop
   * that the phone holds a pairing with, so pairing with one again by hand
   * takes it out. Absent when it is empty.
   */
  removedPlaceIds?: string[];
}

const emptySessionList: StoredSessionList = { schemaVersion: 3, sessions: [], activeDeviceId: null };

// The explicit Light/Dark override from Settings. An absent or unreadable
// value means "no override recorded" — the provider then follows the system
// appearance rather than inventing a theme.
export const createThemePreferenceStore = (adapter: SessionStorageAdapter | null) => {
  let cachedPreference: ThemePreference | null = null;
  let cachedAgentCharacters: boolean | null = null;

  return {
    async getPreference(): Promise<ThemePreference | null> {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) {
        return cachedPreference;
      }

      cachedPreference = readThemePreference(await activeAdapter.getItem(themePreferenceKey));
      return cachedPreference;
    },
    // Caching first keeps the choice applied for this session even when it
    // cannot be written. Rejecting afterwards is what lets Settings say so:
    // resolving here would report a durable save that never happened.
    async savePreference(preference: ThemePreference) {
      cachedPreference = preference;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) {
        throw new Error(copy.phone.storage.sessionStore.themeNotPersisted);
      }

      await activeAdapter.setItem(themePreferenceKey, preference);
    },
    // Absent or unreadable is "never chosen", which the provider reads as on.
    async getAgentCharacters(): Promise<boolean | null> {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) {
        return cachedAgentCharacters;
      }

      const stored = await activeAdapter.getItem(agentCharactersKey);
      cachedAgentCharacters = stored === "on" ? true : stored === "off" ? false : null;
      return cachedAgentCharacters;
    },
    async saveAgentCharacters(enabled: boolean) {
      cachedAgentCharacters = enabled;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) {
        throw new Error(copy.phone.storage.sessionStore.agentCharactersNotPersisted);
      }

      await activeAdapter.setItem(agentCharactersKey, enabled ? "on" : "off");
    },
  };
};

export function readThemePreference(value: string | null): ThemePreference | null {
  // "herbarium" was the light theme's name until 2026-09-01; a phone that
  // pinned it keeps a light theme rather than silently falling back to system.
  if (value === "herbarium") {
    return "light";
  }
  return value === "system" ||
    value === "builddog-light" ||
    value === "builddog-dark" ||
    value === "light" ||
    value === "dark"
    ? value
    : null;
}

/**
 * A stored list of ids survives an unreadable or half-written value as an empty
 * list rather than a crash, so a corrupt value can never wedge the app.
 * Duplicates are collapsed.
 */
export function readStoredIdList(value: string | null): string[] {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const keys = parsed
      .filter((key): key is string => typeof key === "string")
      .map((key) => key.trim())
      .filter(Boolean);
    return [...new Set(keys)];
  } catch {
    return [];
  }
}

export interface DeviceNotesStore {
  getChatsOpened(): Promise<Record<string, number>>;
  markChatOpened(key: string, at: number): Promise<Record<string, number>>;
  /**
   * Moves a chat's opened stamp back to `at`, and never forward: a Mark unread
   * made after this phone last opened the chat, which that opening must not
   * hide (`visitRewindApplies`). The one write that lowers a stamp.
   */
  rewindChatOpened(key: string, at: number): Promise<Record<string, number>>;
  getReadNoticeIds(): Promise<string[]>;
  saveReadNoticeIds(ids: string[]): Promise<void>;
  /** How Home groups its chats; never chosen reads as Recent. */
  getChatGrouping(): Promise<ChatGrouping>;
  saveChatGrouping(grouping: ChatGrouping): Promise<void>;
  /** Whether each chat on Home takes two lines or one; never chosen reads as two. */
  getChatRowStyle(): Promise<ChatRowStyle>;
  saveChatRowStyle(style: ChatRowStyle): Promise<void>;
  /** What a one-line row shows before its title; never chosen reads as its project. */
  getChatLineDetail(): Promise<ChatLineDetail>;
  saveChatLineDetail(detail: ChatLineDetail): Promise<void>;
  /** What a message sent while an agent works does by default; never chosen reads as Queue. */
  getFollowUpBehavior(): Promise<FollowUpBehavior>;
  saveFollowUpBehavior(behavior: FollowUpBehavior): Promise<void>;
}

/**
 * The phone's own notes about what it has seen: when each chat was last
 * opened, which can-wait notices are read, how Home groups and draws its chats, and
 * what a message sent mid-turn does.
 *
 * Deliberately a *device* store rather than anything sent to a desktop. "I have
 * seen this" is a fact about this phone, not about the run — a second phone
 * paired to the same desktop has its own answer, and syncing it would mean one
 * phone clearing another's gold rows.
 *
 * Every read survives a corrupt or half-written value as the empty answer. The
 * worst case is a row drawing green once more than it should, which is strictly
 * better than a wedged list.
 */
export const createDeviceNotesStore = (adapter: SessionStorageAdapter | null): DeviceNotesStore => {
  let cachedChatsOpened: Record<string, number> = {};
  // The stored map is read once, before the first write: writing the cache
  // alone after a relaunch replaced everything stored with only what this run
  // had opened, so every chat seen before it drew green again.
  let chatsOpenedLoad: Promise<void> | null = null;
  let cachedReadIds: string[] = [];
  let cachedGrouping: ChatGrouping = "recent";
  let cachedRowStyle: ChatRowStyle = "full";
  let cachedLineDetail: ChatLineDetail = "project";
  let cachedFollowUp: FollowUpBehavior = "steer";
  // One write of the opened-at map at a time. Marks made while one is going
  // out are written together by the one after it: a fresh pairing marks every
  // chat it lists as first seen, and wrote the keychain once per chat.
  let chatsOpenedWrite: Promise<void> | null = null;
  let chatsOpenedUnwritten = false;
  const writeChatsOpened = (activeAdapter: SessionStorageAdapter) => {
    chatsOpenedUnwritten = true;
    chatsOpenedWrite ??= (async () => {
      // Begins once it is the write in progress, so a mark made at any point
      // after this either finds it still looping or finds none and starts one.
      await Promise.resolve();
      try {
        while (chatsOpenedUnwritten) {
          chatsOpenedUnwritten = false;
          await activeAdapter.setItem(chatsOpenedKey, JSON.stringify(cachedChatsOpened));
        }
      } finally {
        chatsOpenedWrite = null;
      }
    })();
    // Settles once a write holding this mark has landed.
    return chatsOpenedWrite;
  };

  const loadChatsOpened = async (activeAdapter: SessionStorageAdapter) => {
    chatsOpenedLoad ??= activeAdapter.getItem(chatsOpenedKey).then(
      (value) => {
        const stored = readStoredChatsOpened(value);
        // Anything marked while the read was in flight is newer than the store.
        for (const [key, at] of Object.entries(cachedChatsOpened)) stored[key] = Math.max(stored[key] ?? 0, at);
        cachedChatsOpened = pruneChatsOpened(stored);
      },
      () => undefined,
    );
    await chatsOpenedLoad;
  };

  return {
    async getChatsOpened() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedChatsOpened;
      await loadChatsOpened(activeAdapter);
      return cachedChatsOpened;
    },
    async markChatOpened(key, at) {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (activeAdapter) await loadChatsOpened(activeAdapter);
      // Monotonic per chat: a clock that jumped backwards must not un-see a
      // row the person has already read.
      const next = { ...cachedChatsOpened, [key]: Math.max(cachedChatsOpened[key] ?? 0, at) };
      cachedChatsOpened = pruneChatsOpened(next);
      if (activeAdapter) await writeChatsOpened(activeAdapter);
      return cachedChatsOpened;
    },
    async rewindChatOpened(key, at) {
      const activeAdapter = await getAvailableAdapter(adapter);
      // Read first: the stored stamp is the one to lower, and a load landing
      // after the write would take the later of the two back.
      if (activeAdapter) await loadChatsOpened(activeAdapter);
      const current = cachedChatsOpened[key];
      if (current === undefined || current <= at) return cachedChatsOpened;
      cachedChatsOpened = { ...cachedChatsOpened, [key]: at };
      if (activeAdapter) await writeChatsOpened(activeAdapter);
      return cachedChatsOpened;
    },
    async getReadNoticeIds() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedReadIds;
      cachedReadIds = readStoredIdList(await activeAdapter.getItem(noticesReadKey));
      return cachedReadIds;
    },
    async saveReadNoticeIds(ids) {
      cachedReadIds = [...new Set(ids.filter(Boolean))];
      const activeAdapter = await getAvailableAdapter(adapter);
      if (activeAdapter) await activeAdapter.setItem(noticesReadKey, JSON.stringify(cachedReadIds));
    },
    async getChatGrouping() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedGrouping;
      cachedGrouping = readChatGrouping(await activeAdapter.getItem(chatGroupingKey));
      return cachedGrouping;
    },
    async saveChatGrouping(grouping) {
      cachedGrouping = grouping;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return;
      await activeAdapter.setItem(chatGroupingKey, grouping);
    },
    async getChatRowStyle() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedRowStyle;
      cachedRowStyle = readChatRowStyle(await activeAdapter.getItem(chatRowStyleKey));
      return cachedRowStyle;
    },
    async saveChatRowStyle(style) {
      cachedRowStyle = style;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (activeAdapter) await activeAdapter.setItem(chatRowStyleKey, style);
    },
    async getChatLineDetail() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedLineDetail;
      cachedLineDetail = readChatLineDetail(await activeAdapter.getItem(chatLineDetailKey));
      return cachedLineDetail;
    },
    async saveChatLineDetail(detail) {
      cachedLineDetail = detail;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (activeAdapter) await activeAdapter.setItem(chatLineDetailKey, detail);
    },
    async getFollowUpBehavior() {
      const activeAdapter = await getAvailableAdapter(adapter);
      if (!activeAdapter) return cachedFollowUp;
      cachedFollowUp = readFollowUpBehavior(await activeAdapter.getItem(followUpBehaviorKey));
      return cachedFollowUp;
    },
    async saveFollowUpBehavior(behavior) {
      cachedFollowUp = behavior;
      const activeAdapter = await getAvailableAdapter(adapter);
      if (activeAdapter) await activeAdapter.setItem(followUpBehaviorKey, behavior);
    },
  };
};

/** Chat key → the millisecond this phone last opened it. Anything else is dropped. */
export function readStoredChatsOpened(value: string | null): Record<string, number> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (key && typeof at === "number" && Number.isFinite(at) && at > 0) out[key] = at;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * The most recent 200 chats. A chat's key is never reused, so this map only
 * grows — and secure storage is a keychain item, not a database. Two hundred is
 * far past any list a person scrolls, and the rows that fall off simply draw
 * their finished state once more.
 */
const CHATS_OPENED_LIMIT = 200;

export function pruneChatsOpened(entries: Record<string, number>): Record<string, number> {
  const ordered = Object.entries(entries).sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(ordered.slice(0, CHATS_OPENED_LIMIT));
}

/** The paired desktops (schema v3). */
export const createSessionListStore = (adapter: SessionStorageAdapter | null) => {
  let cachedList: StoredSessionList = emptySessionList;

  const persist = async (next: StoredSessionList) => {
    const list = withRemovedPlaceIds(next.sessions, next.activeDeviceId, next.removedPlaceIds ?? []);
    cachedList = list;
    const activeAdapter = await getAvailableAdapter(adapter);
    if (activeAdapter) {
      await activeAdapter.setItem(sessionListKey, JSON.stringify(list));
    }
    return list;
  };

  const load = async (): Promise<StoredSessionList> => {
    const activeAdapter = await getAvailableAdapter(adapter);
    if (!activeAdapter) {
      return cachedList;
    }

    const serializedList = await activeAdapter.getItem(sessionListKey);
    cachedList = serializedList ? readStoredSessionList(serializedList) : emptySessionList;
    return cachedList;
  };

  return {
    getSessionList: load,
    async upsertSession(session: MobileSession) {
      const list = await load();
      return persist({
        ...list,
        sessions: upsertSessionIntoList(list.sessions, session),
        activeDeviceId: session.deviceId,
      });
    },
    /** Keep a pairing that the phone was introduced to, and leave the desktop in front as it was. */
    async addSession(session: MobileSession) {
      const list = await load();
      return persist({
        ...list,
        sessions: upsertSessionIntoList(list.sessions, session),
        activeDeviceId: list.activeDeviceId ?? session.deviceId,
      });
    },
    async updateSession(session: MobileSession) {
      const list = await load();
      return persist({
        ...list,
        sessions: list.sessions.map((candidate) => (candidate.deviceId === session.deviceId ? session : candidate)),
      });
    },
    /**
     * Remove a pairing. `remember` is for the person removing the desktop on
     * this phone: its environment id is kept in `removedPlaceIds`, so that no
     * introduction brings it back.
     */
    async removeSession(deviceId: string, options: { remember?: boolean } = {}) {
      const list = await load();
      const removed = list.sessions.find((candidate) => candidate.deviceId === deviceId);
      const sessions = list.sessions.filter((candidate) => candidate.deviceId !== deviceId);
      const removedPlaceIds = list.removedPlaceIds ?? [];
      return persist({
        schemaVersion: 3,
        sessions,
        activeDeviceId: list.activeDeviceId === deviceId ? sessions[0]?.deviceId ?? null : list.activeDeviceId,
        removedPlaceIds:
          options.remember && removed?.environmentId ? [...removedPlaceIds, removed.environmentId] : removedPlaceIds,
      });
    },
    async setActiveSession(deviceId: string) {
      const list = await load();
      if (!list.sessions.some((candidate) => candidate.deviceId === deviceId)) {
        return list;
      }
      return persist({ ...list, activeDeviceId: deviceId });
    },
  };
};

/**
 * The list with the removed desktops that it may still name: never one that
 * the phone holds a pairing with, and no field at all when there are none.
 */
function withRemovedPlaceIds(
  sessions: MobileSession[],
  activeDeviceId: string | null,
  removedPlaceIds: readonly string[],
): StoredSessionList {
  const held = new Set(sessions.flatMap((session) => (session.environmentId ? [session.environmentId] : [])));
  const removed = [...new Set(removedPlaceIds)].filter((id) => isLinkId(id) && !held.has(id));
  return removed.length > 0
    ? { schemaVersion: 3, sessions, activeDeviceId, removedPlaceIds: removed }
    : { schemaVersion: 3, sessions, activeDeviceId };
}

// Each pairing mints a new deviceId, so re-pairing the same desktop would
// otherwise leave a dead entry behind. Treat an entry with the same gateway
// endpoint as the same desktop and replace it.
export function upsertSessionIntoList(sessions: MobileSession[], session: MobileSession): MobileSession[] {
  const filtered = sessions.filter(
    (candidate) => candidate.deviceId !== session.deviceId && candidate.baseUrl !== session.baseUrl,
  );
  return [...filtered, session];
}

export function readStoredSessionList(value: string): StoredSessionList {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return emptySessionList;
    }
    const list = parsed as Partial<StoredSessionList>;
    const sessions = Array.isArray(list.sessions)
      ? list.sessions.filter((session): session is MobileSession => isStoredSession(session))
      : [];
    const activeDeviceId =
      typeof list.activeDeviceId === "string" && sessions.some((session) => session.deviceId === list.activeDeviceId)
        ? list.activeDeviceId
        : sessions[0]?.deviceId ?? null;
    const removedPlaceIds = Array.isArray(list.removedPlaceIds)
      ? list.removedPlaceIds.filter((id): id is string => typeof id === "string")
      : [];
    return withRemovedPlaceIds(sessions, activeDeviceId, removedPlaceIds);
  } catch {
    return emptySessionList;
  }
}

/**
 * The adapter with its availability asked once and then remembered.
 *
 * Every read and write asks first, so a cold start asked the native module
 * nine times before its first value came back. Whether the platform has a
 * keychain does not change while the app runs; a "no", or a failure to say,
 * is asked again next time rather than remembered.
 */
export function rememberAvailability(adapter: SessionStorageAdapter): SessionStorageAdapter {
  let known: Promise<boolean> | null = null;
  return {
    ...adapter,
    isAvailable() {
      known ??= adapter.isAvailable().then(
        (available) => {
          if (!available) known = null;
          return available;
        },
        () => {
          known = null;
          return false;
        },
      );
      return known;
    },
  };
}

export async function getAvailableAdapter(adapter: SessionStorageAdapter | null) {
  if (!adapter) {
    return null;
  }

  try {
    return (await adapter.isAvailable()) ? adapter : null;
  } catch {
    return null;
  }
}

const sessionStatuses: readonly string[] = ["online", "offline", "stale", "revoked"];

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isStoredMachineMark(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const mark = value as Record<string, unknown>;
  return typeof mark.kind === "string" && typeof mark.color === "string";
}

/** A stored v3 pairing, validated field by field; anything malformed is dropped rather than misread. */
export function isStoredSession(value: unknown): value is MobileSession {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const session = value as Partial<MobileSession>;
  return (
    typeof session.deviceId === "string" &&
    typeof session.desktopName === "string" &&
    typeof session.baseUrl === "string" &&
    typeof session.deviceToken === "string" &&
    session.deviceToken.length > 0 &&
    typeof session.pairedAt === "string" &&
    Number.isFinite(Date.parse(session.pairedAt)) &&
    isStringArray(session.tailnetScopes) &&
    (session.tailnetTransportVersion === undefined || Number.isInteger(session.tailnetTransportVersion)) &&
    (session.machineMark === undefined || isStoredMachineMark(session.machineMark)) &&
    (session.environmentId === undefined || isLinkId(session.environmentId)) &&
    (session.pendingDesktopName === undefined || typeof session.pendingDesktopName === "string") &&
    (session.introducedBy === undefined || isLinkId(session.introducedBy)) &&
    (session.status === undefined || sessionStatuses.includes(session.status)) &&
    (session.lastSeenAt === undefined || typeof session.lastSeenAt === "string") &&
    (session.revokedAt === undefined || typeof session.revokedAt === "string")
  );
}

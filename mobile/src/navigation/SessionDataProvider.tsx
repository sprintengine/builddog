import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { readDesktopSnapshot, type DesktopSnapshot } from "../api/desktopReads";
import { askIntroduction, readDesktopPlaces, writePlaceRecord } from "../api/sharedPlaces";
import { readTailnetIdentity } from "../api/tailnetControlClient";
import type { SharedPlaces } from "../../../packages/studio-protocol/src/public";
import { createPlacesRunner, forgottenSessions } from "../features/settings/phonePlaces";
import type { MobileSession } from "../api/types";
import { watchReturnFromBackground } from "../components/appForeground";
import { shouldShowSignedInNavigation } from "./sessionFlow";

interface SessionDataValue {
  /** The active desktop. */
  session: MobileSession | null;
  sessions: MobileSession[];
  activeDeviceId: string | null;

  /** What the active desktop last answered; a read that fails leaves it as it was. */
  snapshot: DesktopSnapshot | null;
  /** True only while a pull-to-refresh is in flight, so the spinner never self-starts. */
  isRefreshing: boolean;
  refreshSnapshot: () => void;
  /**
   * Keep the snapshot read while the caller is mounted; returns the release.
   * Nothing on the chat list draws from the snapshot, so it is read
   * only while a screen that does is open (`useSnapshot`).
   */
  watchSnapshot: () => () => void;

  isFleetRefreshing: boolean;
  /** Ask every paired desktop for the shared list of places again. */
  refreshFleet: () => void;
  /** The places that the paired desktops share, merged; null until a desktop has shared them. */
  sharedPlaces: SharedPlaces | null;
  /** A desktop answered a read of its chats: one that the last read of the places did not hear from is asked for them again. */
  desktopAnswered: (deviceId: string) => void;
  /** Forget a place on every desktop that the phone reaches, so it leaves every device's list. */
  forgetPlace: (placeId: string) => void;

  selectSession: (deviceId: string) => void;
  /** The person removes a desktop on this phone; no introduction brings it back until it is paired by hand. */
  removeSession: (deviceId: string) => void;
  /** Rename a paired desktop, here and on the desktop, which keeps the name the same on the owner's other ones. */
  renameSession: (deviceId: string, name: string) => void;
  connectSession: (session: MobileSession) => void;
  /** Record that a paired desktop revoked this phone, whichever desktop is active. */
  markDeviceRevoked: (deviceId: string) => void;
}

// Exported for the screenshot harness (src/__verify__), which feeds fixture data
// to the real navigators. Nothing in the app reads it directly.
export const SessionDataContext = createContext<SessionDataValue | null>(null);
export type { SessionDataValue };

export interface SessionDataProviderProps {
  session: MobileSession | null;
  sessions: MobileSession[];
  activeDeviceId: string | null;
  /** The environment ids of the desktops that the person removed on this phone. */
  removedPlaceIds: readonly string[];
  onSelectSession: (deviceId: string) => void | Promise<void>;
  /** Remove a pairing; `remember` when the person removed it, so that the places pass does not bring it back. */
  onRemoveSession: (deviceId: string, options?: { remember?: boolean }) => void | Promise<void>;
  onRenameSession: (deviceId: string, name: string) => void | Promise<void>;
  onSessionConnected: (session: MobileSession) => void | Promise<void>;
  /** Keep a pairing that a desktop introduced this phone to, leaving the desktop in front as it was. */
  onSessionIntroduced: (session: MobileSession) => void | Promise<void>;
  /** Keep the environment id that a desktop paired by hand said in its answer. */
  onSessionIdentified: (deviceId: string, environmentId: string) => void | Promise<void>;
  onSessionRevoked: (session: MobileSession) => void | Promise<void>;
  children: ReactNode;
}

/**
 * Everything the screens read from the desktop beside its chats: the paired
 * desktops, the active one's snapshot, and the places that they share.
 */
export function SessionDataProvider({
  session,
  sessions,
  activeDeviceId,
  removedPlaceIds,
  children,
  ...onHandlers
}: SessionDataProviderProps) {
  const [snapshot, setSnapshot] = useState<DesktopSnapshot | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isFleetRefreshing, setIsFleetRefreshing] = useState(false);
  // How many open screens draw from the snapshot. The read and the watch
  // below run only while one does.
  const [snapshotWatchers, setSnapshotWatchers] = useState(0);
  const snapshotWanted = snapshotWatchers > 0;
  const watchSnapshot = useCallback(() => {
    setSnapshotWatchers((count) => count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setSnapshotWatchers((count) => count - 1);
    };
  }, []);

  // The app shell hands these over anew on each of its renders. Read through a
  // ref, what the screens are given stays the same, and a render of the shell
  // that changes no pairing redraws none of them.
  const handlers = useRef(onHandlers);
  handlers.current = onHandlers;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  // The desktop a snapshot read must belong to. A read issued for desktop A can
  // resolve *after* the user has switched to B; without this identity check the
  // late result would write A's rows into B's state.
  const activeDeviceIdRef = useRef<string | null>(session?.deviceId ?? null);

  const effectiveSession = useMemo(
    () =>
      session
        ? {
            ...session,
            lastSeenAt: session.lastSeenAt ?? session.pairedAt,
            status: session.status ?? "online",
          }
        : null,
    [session],
  );

  // Switching desktops drops the outgoing desktop's rows before the incoming
  // desktop's read lands. Keeping them would draw desktop A's pages under desktop
  // B's name.
  useEffect(() => {
    activeDeviceIdRef.current = session?.deviceId ?? null;
    setSnapshot(null);
    // A refresh in flight for the outgoing desktop is about to be dropped by the
    // identity guard, so clear the spinner here or it would spin forever.
    setIsRefreshing(false);
  }, [session?.deviceId]);

  /** A read that fails, or that belongs to a desktop the user has left, leaves what is shown as it was. */
  const readSnapshot = useCallback(async (from: MobileSession) => {
    const result = await readDesktopSnapshot(from);
    if (result.ok && result.data && from.deviceId === activeDeviceIdRef.current) setSnapshot(result.data);
  }, []);

  useEffect(() => {
    if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession)) setSnapshot(null);
    // Read when a screen that draws it opens; what was read last stays.
    else if (snapshotWanted) void readSnapshot(effectiveSession);
    // The connection is keyed by the endpoint and token below; the session object
    // itself is rebuilt on every status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveSession?.deviceId,
    effectiveSession?.baseUrl,
    effectiveSession?.deviceToken,
    effectiveSession?.status,
    readSnapshot,
    snapshotWanted,
  ]);

  /** Pull-to-refresh: owns the spinner, never blanks the list while it reads. */
  const refreshSnapshot = useCallback(() => {
    if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession)) return;
    setIsRefreshing(true);
    void readSnapshot(effectiveSession).then(() => {
      // A stale read landing after a switch must not touch the new desktop's spinner.
      if (effectiveSession.deviceId === activeDeviceIdRef.current) setIsRefreshing(false);
    });
  }, [effectiveSession, readSnapshot]);

  // Foreground freshness: while a screen draws from the snapshot, coming back
  // from a real spell in the background reads it again for what moved while the
  // phone was away.
  useEffect(() => {
    if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession) || !snapshotWanted) {
      return;
    }
    return watchReturnFromBackground(AppState, () => void readSnapshot(effectiveSession));
  }, [effectiveSession, readSnapshot, snapshotWanted]);

  // The shared list of places, and the introductions in it (phonePlaces.ts):
  // read when the app starts, when the pairings change, and on a refresh of
  // the fleet. One pass runs at a time, and each is kept whole.
  const [sharedPlaces, setSharedPlaces] = useState<SharedPlaces | null>(null);
  const removedForPlaces = useRef(removedPlaceIds);
  removedForPlaces.current = removedPlaceIds;
  const [placesRunner] = useState(() =>
    createPlacesRunner({
      sessions: () => sessionsRef.current,
      removed: () => removedForPlaces.current,
      io: {
        read: (candidate) => readDesktopPlaces(candidate),
        introduce: (candidate, placeId) => askIntroduction(candidate, placeId),
        answeredAs: async (candidate) => {
          const identity = await readTailnetIdentity({ baseUrl: candidate.baseUrl, deviceToken: candidate.deviceToken });
          return identity.ok && identity.data ? identity.data.environmentId : undefined;
        },
        now: () => new Date().toISOString(),
      },
      keep: async ({ shared, introduced, identified }) => {
        setSharedPlaces(shared.lists.length > 0 ? shared : null);
        // A place that the owner forgot after this phone paired with it is no longer paired here.
        for (const session of forgottenSessions(shared, sessionsRef.current))
          await handlers.current.onRemoveSession(session.deviceId);
        for (const { deviceId, environmentId } of identified) await handlers.current.onSessionIdentified(deviceId, environmentId);
        for (const session of introduced) await handlers.current.onSessionIntroduced(session);
      },
    }),
  );
  const refreshPlaces = useCallback(() => void placesRunner.run(), [placesRunner]);
  const desktopAnswered = useCallback((deviceId: string) => void placesRunner.answered(deviceId), [placesRunner]);
  // Every desktop that the phone reaches is told; the rest hear it as the list spreads.
  const forgetPlace = useCallback(
    (placeId: string) =>
      void Promise.all(
        sessionsRef.current
          .filter((candidate) => candidate.status !== "revoked")
          .map((candidate) => writePlaceRecord(candidate, "forget", placeId)),
      ).then(refreshPlaces),
    [refreshPlaces],
  );
  // The pairings by id and grant: a change of status alone does not read again.
  const pairingsKey = sessions.map((candidate) => `${candidate.deviceId}:${candidate.tailnetScopes.join(",")}`).join("|");
  useEffect(() => refreshPlaces(), [pairingsKey, refreshPlaces]);

  const refreshFleet = useCallback(() => {
    setIsFleetRefreshing(true);
    void placesRunner.run().finally(() => setIsFleetRefreshing(false));
  }, [placesRunner]);

  const [actions] = useState(() => ({
    selectSession: (deviceId: string) => void handlers.current.onSelectSession(deviceId),
    removeSession: (deviceId: string) => void handlers.current.onRemoveSession(deviceId, { remember: true }),
    renameSession: (deviceId: string, name: string) => void handlers.current.onRenameSession(deviceId, name),
    connectSession: (next: MobileSession) =>
      void handlers.current.onSessionConnected({
        ...next,
        lastSeenAt: next.lastSeenAt ?? new Date().toISOString(),
        status: "online",
      }),
    markDeviceRevoked: (deviceId: string) => {
      const target = sessionsRef.current.find((candidate) => candidate.deviceId === deviceId);
      if (target && target.status !== "revoked")
        void handlers.current.onSessionRevoked({ ...target, status: "revoked", revokedAt: new Date().toISOString() });
    },
  }));

  const value = useMemo<SessionDataValue>(
    () => ({
      session: effectiveSession,
      sessions,
      activeDeviceId,
      snapshot,
      isRefreshing,
      refreshSnapshot,
      watchSnapshot,
      isFleetRefreshing,
      refreshFleet,
      sharedPlaces,
      desktopAnswered,
      forgetPlace,
      ...actions,
    }),
    [
      actions,
      activeDeviceId,
      desktopAnswered,
      effectiveSession,
      forgetPlace,
      isFleetRefreshing,
      isRefreshing,
      refreshFleet,
      refreshSnapshot,
      sessions,
      sharedPlaces,
      snapshot,
      watchSnapshot,
    ],
  );

  return <SessionDataContext.Provider value={value}>{children}</SessionDataContext.Provider>;
}

/**
 * The session data, with the desktop snapshot kept read for as long as the
 * calling screen is mounted. For the screens that draw from it: Settings' web
 * count and the web targets.
 */
export function useSnapshot(): SessionDataValue {
  const value = useSessionData();
  const { watchSnapshot } = value;
  useEffect(() => watchSnapshot(), [watchSnapshot]);
  return value;
}

/** Holds the snapshot read while mounted, for a screen drawn from a render callback. */
export function SnapshotWatch(): null {
  useSnapshot();
  return null;
}

export function useSessionData(): SessionDataValue {
  const value = useContext(SessionDataContext);
  if (!value) {
    // not-copy: only a programming mistake, a hook used outside its provider, can raise this.
    throw new Error("useSessionData must be called inside a SessionDataProvider.");
  }
  return value;
}

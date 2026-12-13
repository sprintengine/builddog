import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { readDesktopSnapshot, type DesktopSnapshot } from "../api/desktopReads";
import { askIntroduction, readDesktopPlaces, writePlaceRecord } from "../api/sharedPlaces";
import { readTailnetIdentity } from "../api/tailnetControlClient";
import type { SharedPlaces } from "../../../packages/studio-protocol/src/public";
import { createPlacesRunner, forgottenSessions } from "../features/settings/phonePlaces";
import type { ApiResult, DesktopSessionStatus, MobileSession } from "../api/types";
import type { FleetRowState } from "../features/fleet/fleetLogic";
import { watchReturnFromBackground } from "../components/appForeground";
import { shouldShowSignedInNavigation } from "./sessionFlow";
import { copy as appCopy } from "../../../src/shared/copy";

export type SnapshotState = "idle" | "loading" | "ready" | "error";

interface SessionDataValue {
  /** The active desktop with its live status folded in. */
  session: MobileSession | null;
  sessions: MobileSession[];
  activeDeviceId: string | null;

  snapshot: DesktopSnapshot | null;
  snapshotState: SnapshotState;
  snapshotError: string | null;
  /** True only while a pull-to-refresh is in flight, so the spinner never self-starts. */
  isRefreshing: boolean;
  refreshSnapshot: () => void;
  /** Epoch ms of the last successful read, for the "updated Xm ago" indicator. */
  lastUpdatedAt: number | null;
  /**
   * Keep the snapshot read while the caller is mounted; returns the release.
   * Nothing on the chat list draws from the snapshot, so it is read, and
   * polled, only while a screen that does is open (`useSnapshot`).
   */
  watchSnapshot: () => () => void;

  fleetRowStates: Record<string, FleetRowState>;
  isFleetRefreshing: boolean;
  /** Read the fleet again, and the shared list of places with it. */
  refreshFleet: () => void;
  /** The places that the paired desktops share, merged; null until a desktop has shared them. */
  sharedPlaces: SharedPlaces | null;
  /** Forget a place on every desktop that the phone reaches, so it leaves every device's list. */
  forgetPlace: (placeId: string) => void;

  selectSession: (deviceId: string) => void;
  /** The person removes a desktop on this phone; no introduction brings it back until it is paired by hand. */
  removeSession: (deviceId: string) => void;
  /**
   * Rename a paired desktop on this phone.
   *
   * Local only. A tailnet pairing carries an endpoint and nothing else, so the
   * phone's default name is "Desktop on <address>" — a placeholder, not a name
   * (`createMobileSessionFromTailnetPairing`). The desktop's own hostname is
   * not on the wire and `tailnet.status` is local-socket only, so the honest
   * fix is to let the person name it. Nothing is sent anywhere.
   */
  renameSession: (deviceId: string, name: string) => void;
  connectSession: (session: MobileSession) => void;
  markCurrentDeviceRevoked: () => void;
  /** Record that a paired desktop revoked this phone, whichever desktop is active. */
  markDeviceRevoked: (deviceId: string) => void;
  disconnect: () => void;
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
  onDisconnect: () => void;
  children: ReactNode;
}

/**
 * Everything the screens read from the desktop beside its chats: the paired
 * desktops, the active one's snapshot, and the fleet's reachability.
 */
export function SessionDataProvider({
  session,
  sessions,
  activeDeviceId,
  removedPlaceIds,
  onSelectSession,
  onRemoveSession,
  onRenameSession,
  onSessionConnected,
  onSessionIntroduced,
  onSessionIdentified,
  onSessionRevoked,
  onDisconnect,
  children,
}: SessionDataProviderProps) {
  const [sessionStatusOverride, setSessionStatusOverride] = useState<DesktopSessionStatus | null>(null);
  const [snapshot, setSnapshot] = useState<DesktopSnapshot | null>(null);
  const [snapshotState, setSnapshotState] = useState<SnapshotState>("idle");
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [fleetRowStates, setFleetRowStates] = useState<Record<string, FleetRowState>>({});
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

  // The desktop a snapshot read must belong to. A read issued for desktop A can
  // resolve *after* the user has switched to B; without this identity check the
  // late result would write A's rows into B's state. Every `applySnapshotResult` call passes the deviceId it
  // was issued for and is dropped if it no longer matches this ref.
  const activeDeviceIdRef = useRef<string | null>(session?.deviceId ?? null);

  const effectiveSession = useMemo(
    () =>
      session
        ? {
            ...session,
            lastSeenAt: session.lastSeenAt ?? session.pairedAt,
            status: sessionStatusOverride ?? session.status ?? "online",
          }
        : null,
    [session, sessionStatusOverride],
  );

  // Switching desktops drops the outgoing desktop's rows before the incoming
  // desktop's read lands. Keeping them would draw desktop A's pages under desktop
  // B's name.
  useEffect(() => {
    activeDeviceIdRef.current = session?.deviceId ?? null;
    setSessionStatusOverride(null);
    setSnapshot(null);
    setSnapshotState("idle");
    setSnapshotError(null);
    // A refresh in flight for the outgoing desktop is about to be dropped by the
    // identity guard, so clear the spinner here or it would spin forever.
    setIsRefreshing(false);
  }, [session?.deviceId]);

  /**
   * A failed read is a failed *read*, not a desktop with nothing on it. The last
   * good snapshot stays on screen under an error banner, because pull-to-refresh
   * is the only refresh affordance and blanking the list would strand the user
   * with an empty panel and no way back to the rows they were reading.
   */
  const applySnapshotResult = useCallback((result: ApiResult<DesktopSnapshot>, issuingDeviceId: string | null) => {
    // Drop a read that belongs to a desktop the user has already left.
    if (issuingDeviceId !== activeDeviceIdRef.current) {
      return;
    }
    if (result.ok && result.data) {
      setLastUpdatedAt(Date.now());
      setSnapshotState("ready");
      setSnapshotError(null);
      setSnapshot(result.data);
      return;
    }
    setSnapshotState("error");
    setSnapshotError(result.message ?? appCopy.phone.navigation.sessionDataProvider.theDesktopDidNotAnswer2);
  }, []);

  useEffect(() => {
    let isMounted = true;

    const loadSnapshot = async () => {
      if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession)) {
        setSnapshot(null);
        setSnapshotState("idle");
        setSnapshotError(null);
        return;
      }
      // Read when a screen that draws it opens; what was read last stays.
      if (!snapshotWanted) return;

      setSnapshotState("loading");
      setSnapshotError(null);

      const issuingDeviceId = effectiveSession.deviceId;
      const result = await readDesktopSnapshot(effectiveSession);
      if (isMounted) {
        applySnapshotResult(result, issuingDeviceId);
      }
    };

    void loadSnapshot();

    return () => {
      isMounted = false;
    };
    // The client factory is keyed by the endpoint and token below; the session object
    // itself is rebuilt on every status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveSession?.deviceId,
    effectiveSession?.baseUrl,
    effectiveSession?.deviceToken,
    effectiveSession?.status,
    applySnapshotResult,
    snapshotWanted,
  ]);

  /** Pull-to-refresh: owns the spinner, never blanks the list while it reads. */
  const refreshSnapshot = useCallback(() => {
    if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession)) {
      setSnapshot(null);
      setSnapshotState("idle");
      return;
    }

    const issuingDeviceId = effectiveSession.deviceId;
    setIsRefreshing(true);
    void readDesktopSnapshot(effectiveSession).then((result) => {
        applySnapshotResult(result, issuingDeviceId);
        // Only the read that still owns the active desktop may clear the spinner;
        // a stale read landing after a switch must not touch the new desktop's state.
        if (issuingDeviceId === activeDeviceIdRef.current) {
          setIsRefreshing(false);
        }
      });
  }, [applySnapshotResult, effectiveSession]);

  /** Read again without the pull-to-refresh spinner. */
  const reloadQuietly = useCallback(
    (activeSession: MobileSession) => {
      void readDesktopSnapshot(activeSession).then((result) => applySnapshotResult(result, activeSession.deviceId));
    },
    [applySnapshotResult],
  );

  // Foreground freshness: while a screen draws from the snapshot, coming back
  // from a real spell in the background reads it again for what moved while the
  // phone was away.
  useEffect(() => {
    if (!effectiveSession || !shouldShowSignedInNavigation(effectiveSession) || !snapshotWanted) {
      return;
    }
    return watchReturnFromBackground(AppState, () => reloadQuietly(effectiveSession));
  }, [effectiveSession, reloadQuietly, snapshotWanted]);

  // The shared list of places, and the introductions in it (phonePlaces.ts):
  // read when the app starts, when the pairings change, and on a refresh of
  // the fleet. One pass runs at a time, and each is kept whole.
  const [sharedPlaces, setSharedPlaces] = useState<SharedPlaces | null>(null);
  const sessionsForPlaces = useRef(sessions);
  sessionsForPlaces.current = sessions;
  const removedForPlaces = useRef(removedPlaceIds);
  removedForPlaces.current = removedPlaceIds;
  const keepFound = useRef({ onSessionIntroduced, onSessionIdentified, onRemoveSession });
  keepFound.current = { onSessionIntroduced, onSessionIdentified, onRemoveSession };
  const [placesRunner] = useState(() =>
    createPlacesRunner({
      sessions: () => sessionsForPlaces.current,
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
        for (const session of forgottenSessions(shared, sessionsForPlaces.current))
          await keepFound.current.onRemoveSession(session.deviceId);
        for (const { deviceId, environmentId } of identified) await keepFound.current.onSessionIdentified(deviceId, environmentId);
        for (const session of introduced) await keepFound.current.onSessionIntroduced(session);
      },
    }),
  );
  const refreshPlaces = useCallback(() => void placesRunner.run(), [placesRunner]);
  // Every desktop that the phone reaches is told; the rest hear it as the list spreads.
  const forgetPlace = useCallback(
    (placeId: string) =>
      void Promise.all(
        sessionsForPlaces.current
          .filter((candidate) => candidate.status !== "revoked")
          .map((candidate) => writePlaceRecord(candidate, "forget", placeId)),
      ).then(refreshPlaces),
    [refreshPlaces],
  );
  // The pairings by id and grant: a change of status alone does not read again.
  const pairingsKey = sessions.map((candidate) => `${candidate.deviceId}:${candidate.tailnetScopes.join(",")}`).join("|");
  useEffect(() => refreshPlaces(), [pairingsKey, refreshPlaces]);

  const refreshFleet = useCallback(() => {
    refreshPlaces();
    const online = sessions.filter((candidate) => (candidate.status ?? "online") === "online");

    if (online.length === 0) {
      setFleetRowStates({});
      return;
    }

    setIsFleetRefreshing(true);
    setFleetRowStates((current) => {
      const next: Record<string, FleetRowState> = { ...current };
      for (const candidate of online) {
        next[candidate.deviceId] = { kind: "loading" };
      }
      return next;
    });

    void Promise.all(
      online.map(async (candidate) => {
        const result = await readDesktopSnapshot(candidate);
        setFleetRowStates((current) => ({
          ...current,
          [candidate.deviceId]:
            result.ok && result.data
              ? { kind: "ready" }
              : { kind: "error", message: result.message ?? appCopy.phone.navigation.sessionDataProvider.theDesktopDidNotAnswer },
        }));
      }),
    ).then(() => setIsFleetRefreshing(false));
  }, [refreshPlaces, sessions]);

  const markCurrentDeviceRevoked = useCallback(() => {
    if (effectiveSession) {
      void onSessionRevoked({
        ...effectiveSession,
        status: "revoked",
        revokedAt: new Date().toISOString(),
      });
    }
    setSessionStatusOverride("revoked");
  }, [effectiveSession, onSessionRevoked]);

  const markDeviceRevoked = useCallback(
    (deviceId: string) => {
      if (effectiveSession?.deviceId === deviceId) {
        markCurrentDeviceRevoked();
        return;
      }
      const target = sessions.find((candidate) => candidate.deviceId === deviceId);
      if (target && target.status !== "revoked") {
        void onSessionRevoked({ ...target, status: "revoked", revokedAt: new Date().toISOString() });
      }
    },
    [effectiveSession, markCurrentDeviceRevoked, onSessionRevoked, sessions],
  );

  const connectSession = useCallback(
    (nextSession: MobileSession) => {
      setSessionStatusOverride(null);
      void onSessionConnected({
        ...nextSession,
        lastSeenAt: nextSession.lastSeenAt ?? new Date().toISOString(),
        status: "online",
      });
    },
    [onSessionConnected],
  );

  const value = useMemo<SessionDataValue>(() => {
    return {
      session: effectiveSession,
      sessions,
      activeDeviceId,
      snapshot,
      snapshotState,
      snapshotError,
      isRefreshing,
      refreshSnapshot,
      lastUpdatedAt,
      watchSnapshot,
      fleetRowStates,
      isFleetRefreshing,
      refreshFleet,
      sharedPlaces,
      forgetPlace,
      selectSession: (deviceId) => void onSelectSession(deviceId),
      removeSession: (deviceId) => void onRemoveSession(deviceId, { remember: true }),
      renameSession: (deviceId, name) => void onRenameSession(deviceId, name),
      connectSession,
      markCurrentDeviceRevoked,
      markDeviceRevoked,
      disconnect: onDisconnect,
    };
  }, [
    activeDeviceId,
    connectSession,
    onDisconnect,
    effectiveSession,
    fleetRowStates,
    forgetPlace,
    isFleetRefreshing,
    isRefreshing,
    lastUpdatedAt,
    markCurrentDeviceRevoked,
    markDeviceRevoked,
    onRemoveSession,
    onRenameSession,
    onSelectSession,
    refreshFleet,
    refreshSnapshot,
    sessions,
    sharedPlaces,
    snapshot,
    snapshotError,
    snapshotState,
    watchSnapshot,
  ]);

  return <SessionDataContext.Provider value={value}>{children}</SessionDataContext.Provider>;
}

/**
 * The session data, with the desktop snapshot kept read and polled for as
 * long as the calling screen is mounted. For the screens that draw from it:
 * Settings' web count, the web targets, a desktop's revoke button.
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

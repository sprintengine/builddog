import {
  environmentStatus,
  type EnvironmentConnection,
  type EnvironmentStatus,
} from "../../../../packages/client-runtime/src/environments/environmentStatus";
import type { DesktopSessionStatus, MobileSession } from "../../api/types";
import { copy } from "../../../../src/shared/copy";

export type FleetRowState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "error"; message: string };

const statusOrder: Record<DesktopSessionStatus, number> = {
  online: 0,
  stale: 1,
  offline: 2,
  revoked: 3,
};

export function sessionDisplayStatus(session: Pick<MobileSession, "status">): DesktopSessionStatus {
  return session.status ?? "online";
}

// Online desktops first, attention-needing ones next, revoked last; ties break
// on most recent activity so the list reads like a recency feed.
export function orderSessionsForFleet(sessions: MobileSession[]): MobileSession[] {
  return [...sessions].sort((left, right) => {
    const statusDelta = statusOrder[sessionDisplayStatus(left)] - statusOrder[sessionDisplayStatus(right)];
    if (statusDelta !== 0) {
      return statusDelta;
    }
    const leftSeen = Date.parse(left.lastSeenAt ?? left.pairedAt);
    const rightSeen = Date.parse(right.lastSeenAt ?? right.pairedAt);
    if (Number.isFinite(leftSeen) && Number.isFinite(rightSeen) && leftSeen !== rightSeen) {
      return rightSeen - leftSeen;
    }
    return left.desktopName.localeCompare(right.desktopName);
  });
}

// How this phone's link to a desktop stands, as the desktop's own lists say a
// machine's: the one function every client reads its words from
// (`environmentStatus`). A pairing the desktop
// refused is fixed by pairing again.
function desktopConnection(session: Pick<MobileSession, "status" | "lastSeenAt">): EnvironmentConnection {
  const lastSeen = session.lastSeenAt ? Date.parse(session.lastSeenAt) : Number.NaN;
  switch (sessionDisplayStatus(session)) {
    case "online":
      return { state: "up", detail: null, lastReachedAt: null };
    case "offline":
      return { state: "offline", detail: null, lastReachedAt: Number.isFinite(lastSeen) ? lastSeen : null };
    case "stale":
      return { state: "signed-out", detail: copy.phone.fleet.fleetLogic.sessionExpired, lastReachedAt: null, remedy: copy.phone.fleet.fleetLogic.pairAgain };
    case "revoked":
      return { state: "signed-out", detail: copy.phone.fleet.fleetLogic.revokedThisDevice, lastReachedAt: null, remedy: copy.phone.fleet.fleetLogic.pairAgain };
  }
}

/** What a desktop's row says of it: the words, tone and action every machine list uses. */
export function desktopStatus(
  session: Pick<MobileSession, "status" | "lastSeenAt" | "desktopName">,
  now: number = Date.now(),
): EnvironmentStatus {
  return environmentStatus(
    { connection: desktopConnection(session), compatibility: "unknown", displayName: session.desktopName },
    now,
  );
}

/** The phone's pill tone for a machine's status tone. */
export function desktopStatusPillTone(status: EnvironmentStatus): "neutral" | "success" | "danger" {
  return status.tone === "good" ? "success" : status.tone === "danger" ? "danger" : "neutral";
}

/** The phone's dot tone for a machine's status tone (a shape, never a bare disc). */
export function desktopStatusDotTone(status: EnvironmentStatus): "good" | "danger" | "neutral" {
  return status.tone === "good" ? "good" : status.tone === "danger" ? "danger" : "neutral";
}

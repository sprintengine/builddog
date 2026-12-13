import type { EnvironmentId, PlaceIntroduction, SharedPlaces } from "../../../../packages/studio-protocol/src/public";
import { mayIntroduce, placeViews, type Pairing, type PlaceView } from "../../../../src/shared/place-states";
import { mergeSharedPlaces, sharedPlacesOf } from "../../../../src/shared/shared-places";
import { tailnetDeviceIsOwners } from "../../../../src/shared/tailnet";
import type { DesktopPlaces } from "../../api/sharedPlaces";
import type { MobileSession } from "../../api/types";
import { tailnetEndpointBaseUrl } from "../pairing/pairingPayload";

// The shared list of places on the phone, and the phone's side of
// introductions (the rules are at the top of `places.ts`).
//
// The phone asks each desktop that it is paired with as the owner's own for
// the list, and merges the answers as a desktop does. A machine on the
// tailnet that the list names, and that the phone has no pairing with, is
// asked for through a desktop that listed it and that the phone is paired
// with directly. The pairing that comes back is kept in the phone's saved list
// beside the others, and the phone connects to that machine directly from
// then on. A machine that answers as another BuildDog than the one asked for
// is not kept.
//
// A pass runs when the app starts, when the pairings change, and when the
// person pulls the list of desktops to refresh it. Nothing runs in between.

/** The pairings that still stand. */
function standing(sessions: readonly MobileSession[]): MobileSession[] {
  return sessions.filter((session) => session.status !== "revoked" && !session.container);
}

/** The phone's pairings in the shape that the shared model reads. */
export function sessionPairings(sessions: readonly MobileSession[]): Pairing[] {
  return standing(sessions).map((session) => ({
    environmentId: session.environmentId,
    endpoint: endpointOf(session.baseUrl),
    scopes: session.tailnetScopes,
    pairedVia: session.introducedBy ? "introduction" : "request",
    machineName: session.desktopName,
  }));
}

function endpointOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

/** How each place stands on the phone. */
export function phonePlaceViews(shared: SharedPlaces | null, sessions: readonly MobileSession[]): PlaceView[] {
  if (!shared) return [];
  const live = standing(sessions);
  return placeViews({
    shared,
    self: null,
    known: (id) => live.some((session) => session.environmentId === id),
    pairings: sessionPairings(sessions),
    client: "phone",
    nameOf: (id) => live.find((session) => session.environmentId === id)?.desktopName ?? null,
  });
}

/** The pairing that an introduction made, as the phone keeps it. */
export function sessionFromIntroduction(
  introduction: PlaceIntroduction,
  introducer: MobileSession,
  now: string,
): MobileSession | null {
  const baseUrl = tailnetEndpointBaseUrl(introduction.endpoint);
  if (!baseUrl || !introducer.environmentId) return null;
  return {
    deviceId: introduction.deviceId,
    desktopName: introduction.machineName,
    baseUrl,
    deviceToken: introduction.deviceToken,
    pairedAt: now,
    lastSeenAt: now,
    status: "online",
    tailnetScopes: [...introduction.scopes],
    environmentId: introduction.placeId,
    introducedBy: introducer.environmentId,
  };
}

export type PlacesPassIo = {
  read: (session: MobileSession) => Promise<DesktopPlaces | null>;
  introduce: (session: MobileSession, placeId: EnvironmentId) => Promise<PlaceIntroduction | null>;
  /** Which BuildDog the new pairing reaches: its environment id, null when it names none, undefined when it did not answer. */
  answeredAs: (session: MobileSession) => Promise<string | null | undefined>;
  now: () => string;
};

/**
 * One pass: the merged list from every desktop that shares it with the phone,
 * and the pairings that introductions made in it, for the caller to keep.
 */
export async function runPlacesPass(
  sessions: readonly MobileSession[],
  io: PlacesPassIo,
): Promise<{ shared: SharedPlaces; introduced: MobileSession[] }> {
  const owners = standing(sessions).filter((session) => tailnetDeviceIsOwners(session.tailnetScopes));
  const reads = await Promise.all(owners.map((session) => io.read(session).catch(() => null)));
  const shared = mergeSharedPlaces(...reads.flatMap((read) => (read ? [read.shared] : [])));
  const introduced: MobileSession[] = [];
  // Every pairing that the phone holds, a revoked one too: a machine that
  // ended the phone's pairing is not joined again behind the person's back.
  const reaches = (environmentId: string, baseUrl: string | null) =>
    [...sessions, ...introduced].some(
      (session) => session.environmentId === environmentId || (baseUrl !== null && session.baseUrl === baseUrl),
    );
  for (const place of sharedPlacesOf(shared)) {
    if (place.kind !== "tailnet" || reaches(place.id, tailnetEndpointBaseUrl(place.tailnet))) continue;
    const through = owners.filter(
      (session) =>
        mayIntroduce(sessionPairings([session])[0]!) &&
        shared.lists.some(
          (list) => list.addedBy === session.environmentId && list.places.some((entry) => entry.id === place.id),
        ),
    );
    for (const introducer of through) {
      const introduction = await io.introduce(introducer, place.id).catch(() => null);
      const session = introduction ? sessionFromIntroduction(introduction, introducer, io.now()) : null;
      if (!session) continue;
      const answered = await io.answeredAs(session).catch(() => undefined);
      // Away just now: the pairing stands, and the machine says who it is on the next read.
      if (answered !== undefined && answered !== place.id) continue;
      introduced.push(session);
      break;
    }
  }
  return { shared, introduced };
}

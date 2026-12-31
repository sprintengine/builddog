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
// person pulls the list of desktops to refresh it. A desktop that did not
// answer a pass is the one reason for another in between: the pass runs again
// when that desktop next answers a read of its chats (`answered`), since the
// chats on its machines can't be listed until it has said which there are.
// One pass runs at a time (`createPlacesRunner`): a refresh during a pass asks
// for one more pass after it, which sees what the first one kept, so two
// passes never introduce the phone to the same machine.
//
// A desktop that the person removed on the phone is not introduced again
// while a desktop still lists it: the phone keeps its environment id beside
// its pairings (`removedPlaceIds` in sessionStore.ts) until the person pairs
// with it again by hand.
//
// A desktop that the person paired by hand has no environment id on the
// phone until its identity is read again. The desktop says it in its answer
// to `places.list`, so the pass uses that, and hands it back to be kept.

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

/**
 * The phone's pairings with places that the owner forgot after the phone paired
 * with them: each is removed from the phone, as a desktop drops its pairing.
 * A pairing made after the forget is kept.
 */
export function forgottenSessions(shared: SharedPlaces | null, sessions: readonly MobileSession[]): MobileSession[] {
  if (!shared) return [];
  const forgotten = new Map<string, number>();
  for (const entry of shared.records)
    if (entry.kind === "forget") forgotten.set(entry.id, Math.max(entry.at, forgotten.get(entry.id) ?? 0));
  return sessions.filter((session) => {
    const at = session.environmentId ? forgotten.get(session.environmentId) : undefined;
    return at !== undefined && Date.parse(session.pairedAt) < at;
  });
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
  /** What the desktop shares, null where it shares nothing with this pairing. Rejects when it did not answer. */
  read: (session: MobileSession) => Promise<DesktopPlaces | null>;
  introduce: (session: MobileSession, placeId: EnvironmentId) => Promise<PlaceIntroduction | null>;
  /** Which BuildDog the new pairing reaches: its environment id, null when it names none, undefined when it did not answer. */
  answeredAs: (session: MobileSession) => Promise<string | null | undefined>;
  now: () => string;
};

export type PlacesPassResult = {
  shared: SharedPlaces;
  /** The pairings that introductions made, to be kept. */
  introduced: MobileSession[];
  /** Desktops that had no environment id on the phone, with the one that each said in its answer. */
  identified: { deviceId: string; environmentId: EnvironmentId }[];
  /** The desktops that did not answer, by device id. */
  unanswered: string[];
};

/**
 * One pass: the merged list from every desktop that shares it with the phone,
 * and the pairings that introductions made in it, for the caller to keep.
 * `removed` holds the environment ids of the desktops that the person removed
 * on the phone, which are not introduced.
 */
export async function runPlacesPass(
  sessions: readonly MobileSession[],
  io: PlacesPassIo,
  removed: readonly string[] = [],
): Promise<PlacesPassResult> {
  const asked = standing(sessions).filter((session) => tailnetDeviceIsOwners(session.tailnetScopes));
  const unanswered: string[] = [];
  const reads = await Promise.all(
    asked.map((session) =>
      io.read(session).catch(() => {
        unanswered.push(session.deviceId);
        return null;
      }),
    ),
  );
  const shared = mergeSharedPlaces(...reads.flatMap((read) => (read ? [read.shared] : [])));
  const identified: PlacesPassResult["identified"] = [];
  const owners = asked.map((session, index) => {
    const answered = reads[index]?.environmentId;
    if (session.environmentId || !answered) return session;
    identified.push({ deviceId: session.deviceId, environmentId: answered });
    return { ...session, environmentId: answered };
  });
  const all = sessions.map((session) => owners.find((owner) => owner.deviceId === session.deviceId) ?? session);
  const introduced: MobileSession[] = [];
  // Every pairing that the phone holds, a revoked one too: a machine that
  // ended the phone's pairing is not joined again behind the person's back.
  const reaches = (environmentId: string, baseUrl: string | null) =>
    [...all, ...introduced].some(
      (session) => session.environmentId === environmentId || (baseUrl !== null && session.baseUrl === baseUrl),
    );
  for (const place of sharedPlacesOf(shared)) {
    if (place.kind !== "tailnet" || removed.includes(place.id)) continue;
    if (reaches(place.id, tailnetEndpointBaseUrl(place.tailnet))) continue;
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
  return { shared, introduced, identified, unanswered };
}

/** How long after one pass for a desktop that is back another may follow, where the desktop fails the read each time. */
const PLACES_RETRY_MS = 60_000;

/**
 * Passes one at a time. A run while a pass is going asks for one more pass
 * after it, and that pass sees the pairings that the first one kept before
 * the caller's list has caught up with them.
 */
export function createPlacesRunner(options: {
  sessions: () => readonly MobileSession[];
  /** The environment ids of the desktops that the person removed on the phone. */
  removed?: () => readonly string[];
  io: PlacesPassIo;
  /** Keep what a pass found. A pass is kept whole before the next one starts. */
  keep: (result: PlacesPassResult) => Promise<void>;
  clock?: () => number;
}): {
  run(): Promise<void>;
  /** A desktop answered something else: one that the last pass did not hear from is asked again. */
  answered(deviceId: string): Promise<void>;
} {
  const clock = options.clock ?? Date.now;
  let unanswered: readonly string[] = [];
  let retriedAt = Number.NEGATIVE_INFINITY;
  let running: Promise<void> | null = null;
  let again = false;
  // What earlier passes kept that the caller's list may not hold yet.
  let introduced: MobileSession[] = [];
  let identified: PlacesPassResult["identified"] = [];
  const current = (): MobileSession[] => {
    const base = options.sessions();
    introduced = introduced.filter((kept) => !base.some((session) => session.deviceId === kept.deviceId));
    identified = identified.filter((kept) =>
      base.some((session) => session.deviceId === kept.deviceId && !session.environmentId),
    );
    const withIds = base.map((session) => {
      const id = identified.find((kept) => kept.deviceId === session.deviceId);
      return id ? { ...session, environmentId: id.environmentId } : session;
    });
    return [...withIds, ...introduced];
  };
  const run = (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          const result = await runPlacesPass(current(), options.io, options.removed?.() ?? []);
          unanswered = result.unanswered;
          await options.keep(result);
          introduced = [...introduced, ...result.introduced];
          identified = [...identified, ...result.identified];
        } catch {
          // The next run asks again.
        }
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  };
  const answered = async (deviceId: string): Promise<void> => {
    if (running || !unanswered.includes(deviceId) || clock() - retriedAt < PLACES_RETRY_MS) return;
    retriedAt = clock();
    await run();
  };
  return { run, answered };
}

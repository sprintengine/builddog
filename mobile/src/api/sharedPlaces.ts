import type { StudioClient } from "../../../packages/client-runtime/src/public";
import {
  STUDIO_SHARED_PLACES_CAPABILITY,
  readPlaceIntroduction,
  readSharedPlaces,
  studioGrantAllows,
  type EnvironmentId,
  type PlaceIntroduction,
  type SharedPlaceRecordKind,
  type SharedPlaces,
} from "../../../packages/studio-protocol/src/public";
import { desktopStudio, type DesktopStudioOptions, type DesktopTarget } from "./desktopStudio";

// The shared list of places, as the phone reads it from each paired desktop,
// and the introductions that it asks for (`places.list`, `places.introduce`).
// Both are an owner's: a pairing without `machine:operate` is not asked, and
// reads as a desktop that shares nothing. Any failure reads the same, because
// the list is asked again on the next refresh.

const ASK_TIMEOUT_MS = 15_000;
/** The desktop asks the third machine in turn, so an introduction may take longer than a read. */
const INTRODUCE_TIMEOUT_MS = 30_000;

/** What one desktop shares: the list, and the environment id of the desktop that answered. */
export type DesktopPlaces = { environmentId: EnvironmentId; shared: SharedPlaces };

async function ask<T>(
  target: DesktopTarget,
  timeoutMs: number,
  options: DesktopStudioOptions,
  work: (client: StudioClient) => Promise<T | null>,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      desktopStudio(target, options).then((client) =>
        client.supports(STUDIO_SHARED_PLACES_CAPABILITY) ? work(client) : null,
      ),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The places that one desktop shares, or null where it shares none with this pairing or did not answer. */
export function readDesktopPlaces(target: DesktopTarget, options: DesktopStudioOptions = {}): Promise<DesktopPlaces | null> {
  return ask(target, ASK_TIMEOUT_MS, options, async (client) => {
    if (!studioGrantAllows(client.welcome.grant, "places.list")) return null;
    const shared = readSharedPlaces(await client.rpc["places.list"]({}));
    return { environmentId: client.welcome.environment.id as EnvironmentId, shared };
  });
}

/** Ask one desktop to introduce this phone to a tailnet place that it listed. Null when it did not. */
export function askIntroduction(
  target: DesktopTarget,
  placeId: EnvironmentId,
  options: DesktopStudioOptions = {},
): Promise<PlaceIntroduction | null> {
  return ask(target, INTRODUCE_TIMEOUT_MS, options, async (client) => {
    if (!studioGrantAllows(client.welcome.grant, "places.introduce")) return null;
    const answer = await client.rpc["places.introduce"]({ commandId: newCommandId(), placeId });
    return readPlaceIntroduction(answer, placeId);
  });
}

/** Write a forget or a revoke on one desktop, which acts on it and passes it on. False when it did not take it. */
export async function writePlaceRecord(
  target: DesktopTarget,
  kind: SharedPlaceRecordKind,
  id: string,
  options: DesktopStudioOptions = {},
): Promise<boolean> {
  const done = await ask(target, ASK_TIMEOUT_MS, options, async (client) => {
    if (!studioGrantAllows(client.welcome.grant, "places.record")) return null;
    await client.rpc["places.record"]({ commandId: newCommandId(), kind, id });
    return true;
  });
  return done === true;
}

function newCommandId(): string {
  return `place-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

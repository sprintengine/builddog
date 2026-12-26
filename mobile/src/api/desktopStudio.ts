import {
  StudioError,
  connect,
  isStudioVersionFailure,
  presentStudioFailure,
  webSocketTransport,
  type StudioClient,
  type StudioClientState,
  type StudioWebSocketConstructor,
} from "../../../packages/client-runtime/src/public";
import type { StudioWelcomeFrame } from "../../../packages/studio-protocol/src/public";
import type { ApiErrorCode, ApiResult } from "./types";
import { readPeerRefusal } from "./tailnetTransport";
import type { AppStateSource } from "../components/appForeground";
import { copy } from "../../../src/shared/copy";

// The phone's one connection to a paired desktop's Studio: the Studio protocol
// every client speaks, on the desktop's tailnet listener at `/tailnet/v1/studio`,
// through the shared client runtime (its socket client, its reconnects, its
// resume by cursor). One socket per desktop, shared by every screen that asks
// it something; it reconnects by itself and is dropped once it closes for good.
//
// Each connection is opened with a ticket the device token buys, good once for
// thirty seconds; its hello presents the same ticket. The token never rides a
// URL. React Native's WebSocket names an Origin of its own unless told not to,
// and the desktop refuses any socket that says one but a desktop window's, so
// this one says none.
//
// What this phone may ask is its pairing's grant, read by the desktop at every
// request: a narrowed pairing is refused `scope_required`, a removed one closes
// the connection.

const TICKET_PATH = "/tailnet/v1/ws-ticket";
const TICKET_TIMEOUT_MS = 10_000;
/** How long an ask may take, where its caller names no wait of its own. */
const ASK_TIMEOUT_MS = 15_000;
/**
 * How long a ticket to a chat container may take. The desktop starts a
 * stopped container first, and waits up to 150 seconds for that and 30 more
 * for the server there to mint the ticket. This is the desktop's own wait for
 * a paired desktop (`CARRIED_TICKET_TIMEOUT_MS` in its tailnet routes), so
 * the phone never gives up before the desktop does.
 */
export const CONTAINER_TICKET_TIMEOUT_MS = 240_000;
/**
 * How long a ticket to a WSL distribution's or an SSH machine's server may
 * take. The desktop does not start a stopped one, but it connects to the
 * server there and gives it 30 seconds to mint the ticket, as it does for a
 * container. This wait is a little longer than that.
 */
export const MACHINE_TICKET_TIMEOUT_MS = 45_000;

/**
 * A paired desktop's Studio, or a server that the desktop carries the phone's
 * connection to. The phone reaches only the desktop itself. The chat
 * containers that the desktop made (`container`), and its WSL distributions
 * and SSH machines (`machine`), are reached through that desktop alone, which
 * carries the connection there (`/tailnet/v1/environments/<id>/studio`).
 * A target names at most one of the two.
 */
export type DesktopTarget = {
  baseUrl: string;
  deviceToken: string;
  /**
   * The environment id of the server in one of the desktop's chat containers.
   * The desktop starts a stopped container when it is asked for one. Absent,
   * the desktop's own Studio, unless `machine` names another server.
   */
  container?: string;
  /**
   * The environment id of the server in one of the desktop's WSL
   * distributions or on one of its SSH machines. The desktop does not start
   * one that is stopped, and it carries only an owner's own pairing there.
   */
  machine?: string;
};

/** The environment id of the server that the desktop carries this target to, or null for the desktop's own Studio. */
export function carriedEnvironmentOf(target: DesktopTarget): string | null {
  return target.container ?? target.machine ?? null;
}

/** The Studio a session names: its desktop's, or the chat container that a container chat's session names. */
export function studioTargetOf(session: DesktopTarget): DesktopTarget {
  return {
    baseUrl: session.baseUrl,
    deviceToken: session.deviceToken,
    ...(session.container ? { container: session.container } : session.machine ? { machine: session.machine } : {}),
  };
}

/**
 * How long a desktop may leave the ping that a return to the app sends
 * unanswered before its connection is made again. The system usually drops a
 * phone's sockets while the app is away and says nothing, so this is shorter
 * than the heartbeat's own wait, with room for a private network that takes a
 * few seconds to come back itself.
 */
const RETURN_PING_MS = 5_000;

type NativeSocket = new (
  url: string,
  protocols: string | string[] | undefined,
  options: { headers: Record<string, string> },
) => unknown;

/** The platform's WebSocket, saying no Origin. */
const noOriginWebSocket = class {
  constructor(url: string) {
    return new (globalThis.WebSocket as unknown as NativeSocket)(url, undefined, { headers: { origin: "" } }) as never;
  }
} as unknown as StudioWebSocketConstructor;

export type DesktopStudioOptions = {
  fetchImpl?: typeof fetch;
  WebSocket?: StudioWebSocketConstructor;
};

/** The words a desktop whose Studio speaks a different protocol window earns. */
export const DESKTOP_STUDIO_OUTDATED = copy.phone.api.desktopStudio.updateBuildDogOnTheDesktop;

/**
 * A ticket for one connection, refused in the runtime's terms: `unauthorized`
 * for a pairing the desktop no longer knows (nothing to retry), `unavailable`
 * for one that did not answer.
 */
async function mintTicket(target: DesktopTarget, fetchImpl: typeof fetch): Promise<{ url: string; token: string }> {
  const carried = carriedEnvironmentOf(target);
  const controller = new AbortController();
  const timeoutMs = target.container ? CONTAINER_TICKET_TIMEOUT_MS : carried ? MACHINE_TICKET_TIMEOUT_MS : TICKET_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(`${target.baseUrl}${TICKET_PATH}`, {
      method: "POST",
      // not-copy: an HTTP authorization header that the desktop parses, which no person reads.
      headers: { authorization: `Bearer ${target.deviceToken}`, "content-type": "application/json" },
      // A carried server is named by its environment id. The desktop starts a stopped chat container
      // first, and refuses a WSL distribution or an SSH machine whose server is not running.
      body: JSON.stringify(carried ? { environmentId: carried } : {}),
      signal: controller.signal,
    });
  } catch {
    throw new StudioError("unavailable", copy.phone.api.desktopStudio.theDesktopDidNotAnswer);
  } finally {
    clearTimeout(timer);
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (response.status === 401) {
    const refusal = readPeerRefusal(401, body);
    // Refused over the tailnet node, not the token: whois could not place this
    // phone for a moment (try again), or knows the pairing from another node.
    if (refusal?.code === "peer_unverified") throw new StudioError("unavailable", refusal.message);
    if (refusal) throw new StudioError("peer_mismatch", refusal.message);
    throw new StudioError("unauthorized", copy.phone.api.desktopStudio.thisPhoneIsNoLonger);
  }
  // A carried server that is gone, did not start or is not running is said in the desktop's words.
  const refusal = body?.error as { message?: unknown } | undefined;
  if (carried && !response.ok && typeof refusal?.message === "string")
    throw new StudioError(response.status === 404 ? "not_found" : "unavailable", refusal.message);
  if (!response.ok || !body || typeof body.ticket !== "string" || typeof body.studioPath !== "string")
    throw new StudioError("unavailable", copy.phone.api.desktopStudio.theDesktopAnswered(response.status));
  const socketBase = target.baseUrl.replace(/^http(s?):/u, "ws$1:");
  return { url: `${socketBase}${body.studioPath}?ticket=${encodeURIComponent(body.ticket)}`, token: body.ticket };
}

const clients = new Map<string, Promise<StudioClient>>();
/** Who wants to hear how a desktop's connection stands, by desktop and pairing. */
const stateListeners = new Map<string, Set<(state: StudioClientState, error?: StudioError) => void>>();
/** What each desktop's Studio last said it serves this pairing: its welcome. */
const welcomes = new Map<string, StudioWelcomeFrame>();
const welcomeListeners = new Map<string, Set<() => void>>();

function heard(key: string, welcome: StudioWelcomeFrame): void {
  if (welcomes.get(key) === welcome) return;
  welcomes.set(key, welcome);
  for (const listener of [...(welcomeListeners.get(key) ?? [])]) listener();
}

function clientKey(target: DesktopTarget): string {
  const carried = carriedEnvironmentOf(target);
  return `${target.baseUrl}\n${target.deviceToken}${carried ? `\n${carried}` : ""}`;
}

/**
 * How many users hold each carried connection now, by client key, and the
 * asks waiting for one to hold it. A carried connection is open only while
 * something uses it (`holdCarriedStudio`). A chat container's socket keeps it
 * from resting, so it is held only while its chat is open on screen and the
 * app is in front. A WSL or SSH server's socket takes one of the pairing's
 * sockets on the desktop, and keeps the desktop's own connection to that
 * server busy, so it is held only while a door is open, or for a moment
 * while its doors are read.
 */
const holds = new Map<string, number>();
const waitingForHold = new Map<string, (() => void)[]>();
/** Moves each time every connection is closed, so that a release from before then lets go of nothing. */
let holdGeneration = 0;

/**
 * Hold a carried connection open until the returned release is called: to
 * a chat container's server, or to a WSL or SSH server. An ask for it while
 * nothing holds it waits for a hold. The last release closes the connection,
 * and the desktop then lets a container rest. The desktop's own Studio needs
 * no hold.
 */
export function holdCarriedStudio(target: DesktopTarget): () => void {
  const key = clientKey(target);
  if (!carriedEnvironmentOf(target)) return () => undefined;
  holds.set(key, (holds.get(key) ?? 0) + 1);
  for (const resume of waitingForHold.get(key)?.splice(0) ?? []) resume();
  const generation = holdGeneration;
  let released = false;
  return () => {
    if (released || generation !== holdGeneration) return;
    released = true;
    const left = (holds.get(key) ?? 1) - 1;
    if (left > 0) {
      holds.set(key, left);
      return;
    }
    holds.delete(key);
    const open = clients.get(key);
    clients.delete(key);
    open?.then((client) => client.close(), () => undefined);
  };
}

/** How long a carried connection that was held for one read stays open after it, by default. */
export const CARRIED_LINGER_MS = 10_000;

/**
 * Hold a carried connection for one read, until the returned release is
 * called, and for `lingerMs` after that. Reads that follow at once, such as a
 * list of doors and then their glyphs, share the one connection, and it
 * closes once they stop.
 */
export function holdCarriedForRead(target: DesktopTarget, lingerMs: number = CARRIED_LINGER_MS): () => void {
  const release = holdCarriedStudio(target);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (lingerMs <= 0) return release();
    const timer = setTimeout(release, lingerMs) as unknown as { unref?: () => void };
    // Under Node, a read's linger does not keep a test run alive.
    timer.unref?.();
  };
}

/**
 * Hold a carried connection while the app is in front, until the returned
 * stop is called: let go when the app goes to the background, and held again
 * when it comes back. What a container chat's screen calls while it is open.
 */
export function holdCarriedWhileInFront(appState: AppStateSource, target: DesktopTarget): () => void {
  let release: (() => void) | null = appState.currentState === "background" ? null : holdCarriedStudio(target);
  const subscription = appState.addEventListener("change", (next) => {
    if (next === "background") {
      release?.();
      release = null;
    } else if (next === "active" && !release) release = holdCarriedStudio(target);
  });
  return () => {
    subscription.remove();
    release?.();
    release = null;
  };
}

/**
 * An API to a carried server whose every call holds the connection for as
 * long as the call takes, and for a moment after (`holdCarriedForRead`). The
 * chat list reads a WSL or SSH machine's chats, and settles or visits them,
 * through such an API, since nothing else holds that connection while it does.
 * An API to the desktop's own Studio is handed back as it is.
 */
export function heldForEachCall<T extends object>(target: DesktopTarget, api: T, lingerMs: number = CARRIED_LINGER_MS): T {
  if (!carriedEnvironmentOf(target)) return api;
  const held: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(api)) {
    if (typeof member !== "function") {
      held[name] = member;
      continue;
    }
    held[name] = (...args: unknown[]) => {
      const release = holdCarriedForRead(target, lingerMs);
      let answer: unknown;
      try {
        answer = (member as (...input: unknown[]) => unknown)(...args);
      } catch (error) {
        release();
        throw error;
      }
      if (answer instanceof Promise) return answer.finally(release);
      release();
      return answer;
    };
  }
  return held as T;
}

/**
 * The desktop's Studio client, connecting on the first ask. Shared per desktop
 * and pairing; a connection that fails, or closes for good, is forgotten, so
 * the next ask connects again.
 */
export function desktopStudio(target: DesktopTarget, options: DesktopStudioOptions = {}): Promise<StudioClient> {
  const key = clientKey(target);
  const held = clients.get(key);
  if (held) return held;
  // A carried connection is opened only while something holds it.
  if (carriedEnvironmentOf(target) && !holds.has(key))
    return new Promise<void>((resume) => {
      const waiting = waitingForHold.get(key) ?? [];
      waiting.push(resume);
      waitingForHold.set(key, waiting);
    }).then(() => desktopStudio(target, options));
  const fetchImpl = options.fetchImpl ?? fetch;
  let connected: StudioClient | null = null;
  const opening = connect({
    // not-copy: this is the name that the phone gives itself in the Studio handshake, and the desktop shows a paired phone under the name it was paired with.
    client: { name: "BuildDog phone" },
    onStateChange: (state, error) => {
      // Each connection's welcome says again what this pairing may use there.
      if (state === "open" && connected) heard(key, connected.welcome);
      for (const listener of [...(stateListeners.get(key) ?? [])]) listener(state, error);
    },
    // A connection that stalls while someone waits is replaced early, as a window's to another machine is.
    heartbeat: { wakeTimeoutMs: RETURN_PING_MS, whileWaiting: true },
    measureClock: true,
    transport: webSocketTransport({
      ticket: () => mintTicket(target, fetchImpl),
      WebSocket: options.WebSocket ?? noOriginWebSocket,
    }),
  });
  clients.set(key, opening);
  opening.then(
    (client) => {
      connected = client;
      heard(key, client.welcome);
      const forget = () => {
        if (clients.get(key) === opening) clients.delete(key);
      };
      client.closed.then(forget, forget);
    },
    () => {
      if (clients.get(key) === opening) clients.delete(key);
    },
  );
  return opening;
}

/** Add a listener under a key until the returned stop is called. */
export function listen<T>(table: Map<string, Set<T>>, key: string, listener: T): () => void {
  const listeners = table.get(key) ?? new Set<T>();
  table.set(key, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && table.get(key) === listeners) table.delete(key);
  };
}

/**
 * Hear each change in how this desktop's connection stands (`open`,
 * `reconnecting`, `parked` with why, `closed`), while the returned stop is
 * not called.
 */
export function watchDesktopStudio(
  target: DesktopTarget,
  listener: (state: StudioClientState, error?: StudioError) => void,
): () => void {
  return listen(stateListeners, clientKey(target), listener);
}

/**
 * Hear each time this desktop's connection is back after a drop, while the
 * returned stop is not called. Nothing said on a push topic while it was down
 * is replayed, so a follower reads again here.
 */
export function onDesktopStudioBack(target: DesktopTarget, listener: () => void): () => void {
  let down = false;
  return watchDesktopStudio(target, (state) => {
    if (state !== "open") {
      down = true;
      return;
    }
    if (!down) return;
    down = false;
    listener();
  });
}

/**
 * What this desktop's Studio last said it serves this pairing (its welcome:
 * its capabilities, its chats' and the grant), or null before it has said
 * anything in this run of the app. What the phone offers is read from here,
 * never from what the desktop said at pairing time.
 */
export function desktopWelcome(target: DesktopTarget): StudioWelcomeFrame | null {
  return welcomes.get(clientKey(target)) ?? null;
}

/** Hear each new welcome from this desktop, while the returned stop is not called. */
export function onDesktopWelcome(target: DesktopTarget, listener: () => void): () => void {
  return listen(welcomeListeners, clientKey(target), listener);
}

/**
 * The app is back from a real spell in the background: ask each open
 * connection whether it still answers, and make it again if not. One that is
 * waiting out a delay between tries connects now. The runtime does this by
 * itself in a browser, from events that React Native does not have.
 */
export function wakeDesktopStudios(): void {
  for (const opening of clients.values()) opening.then((client) => client.wake(), () => undefined);
}

/** Close every desktop's connection: the phone unpaired, or a test is done. */
export function closeDesktopStudios(): void {
  const open = [...clients.values()];
  clients.clear();
  welcomes.clear();
  holds.clear();
  holdGeneration += 1;
  for (const opening of open) opening.then((client) => client.close(), () => undefined);
}

/**
 * A failed ask, in the phone's words for what went wrong: read by the shared
 * runtime (`presentStudioFailure`), so a version refusal names which side to
 * update, the desktop or this app.
 */
export function studioFailure(error: unknown): { errorCode: ApiErrorCode; message: string; code: string | null } {
  const code = error instanceof StudioError ? error.code : null;
  const failure = presentStudioFailure(error);
  const message =
    isStudioVersionFailure(failure.kind) || (error instanceof Error && error.message) ? failure.message : copy.phone.api.desktopStudio.theDesktopCouldNotAnswer;
  switch (failure.kind) {
    case "server-outdated":
      // A desktop whose Studio speaks an older protocol window: said about the desktop.
      return { errorCode: "command_not_supported", message: code === "unsupported_protocol_version" ? message : DESKTOP_STUDIO_OUTDATED, code };
    case "client-outdated":
    case "incompatible":
      return { errorCode: "command_not_supported", message, code };
    case "unauthorized":
      return { errorCode: "unauthenticated", message, code };
    case "forbidden":
      return { errorCode: "unauthorized", message, code };
    default:
      return { errorCode: code === "not_found" || code === "invalid_params" ? "invalid_payload" : "desktop_unavailable", message, code };
  }
}

/**
 * One ask of the desktop's Studio, answered or failed in the phone's words
 * within `timeoutMs`; `silence` is what a desktop that took longer earns. The
 * connection itself stays, to answer the next.
 */
export async function askDesktop<T>(
  target: DesktopTarget,
  work: (client: StudioClient) => Promise<T>,
  {
    timeoutMs = ASK_TIMEOUT_MS,
    silence = copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer,
    ...options
  }: DesktopStudioOptions & { timeoutMs?: number; silence?: string } = {},
): Promise<ApiResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const data = await Promise.race([
      desktopStudio(target, options).then(work),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(silence)), timeoutMs);
      }),
    ]);
    return { ok: true, data };
  } catch (error) {
    const { errorCode, message } = studioFailure(error);
    return { ok: false, errorCode, message };
  } finally {
    clearTimeout(timer);
  }
}

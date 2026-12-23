// The phone's side of one door frame's bridge: what a desktop window's
// bridge does (src/renderer/src/modules/extension-frame-host.ts), for a frame
// that the phone draws in a WebView. The frame speaks the same envelope
// (`{ se: 1, kind, … }`, src/shared/extension-frames.ts); the WebView's page
// hands each message over as JSON (`DOOR_PAGE_BRIDGE` in doorLogic.ts).
//
// - Every message is held to the frame's budget, the one that a window uses.
// - `ready` is answered with `hello`: the theme and the phone's language,
//   after which the frame mounts the extension's entry.
// - Every host call goes to the desktop as `extension.call`, over the phone's
//   own connection there. The desktop checks it as the extension (its
//   approval) and as this phone's pairing (its grant), exactly as it checks a
//   paired window's. A client method that the desktop admitted (a toast,
//   opening another door, following one of the desktop's events, opening a
//   link) is then carried out here.
// - The door's navigation (`nav.set`, `nav.select`) is drawn by the phone as
//   a list, and a press on that list goes back to the frame as `nav.select`,
//   `nav.create` or `nav.menu`. A press that comes before the frame said that
//   it is ready is held until it has, since the page would not hear it.
// - A link (`links.open`) must be a web address, which is checked before the
//   desktop is asked. The phone cannot see a press inside the frame, as a
//   desktop window can, so it asks the person before the link leaves the app
//   (askToOpenLink.ts).
//
// No react-native import, so `node --test` can pin it.

import type { JsonValue } from "../../../../packages/extension-sdk/src/json-value";
import { extensionFrameMethod } from "../../../../packages/extension-sdk/src/services";
import type {
  ExtensionFrameDocument,
  StudioExtensionCall,
  StudioExtensionCallAnswer,
  StudioExtensionFrameRequest,
  StudioModuleEvent,
} from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import {
  EXTENSION_FRAME_EVENTS,
  EXTENSION_FRAME_PROTOCOL,
  createExtensionFrameBudget,
  extensionFrameMessageBytes,
  isExtensionFrameWebLink,
  type ExtensionFrameTheme,
} from "../../../../src/shared/extension-frames";
import { readDoorNav, type DoorNav } from "./doorLogic";

/** Where a door's frame gets its document, sends its host calls and hears its pushes: the desktop's Studio. */
export type DoorStudio = {
  frame(request: StudioExtensionFrameRequest): Promise<ExtensionFrameDocument>;
  /** The list that a door's worker set (`studio.setDoorNav`), now and on each change; null before it set one. Returns the stop. */
  onDoorNav(moduleId: string, doorId: string, deliver: (nav: unknown) => void): () => void;
  call(request: StudioExtensionCall): Promise<StudioExtensionCallAnswer>;
  onEvents(moduleId: string, listener: (event: StudioModuleEvent) => void): () => void;
  onStudioEvents(moduleId: string, event: string, deliver: (payload: unknown) => void): () => void;
  onSettingsChanged(listener: (moduleId: string | null) => void): () => void;
};

/**
 * The door navigation contract's names on the bridge: the frame's two
 * requests, and the three events that the phone's list sends it.
 */
export const DOOR_NAV = {
  set: "nav.set",
  select: "nav.select",
  events: { select: "nav.select", create: "nav.create", menu: "nav.menu" },
} as const;

/** What a client method does on the phone, once the desktop admitted it. */
export type DoorHostClient = {
  toast(params: Record<string, unknown>): void;
  /** Open another door of the same extension; false when it has none of that id. */
  openDoor(id: string): boolean;
  /** Follow one of the desktop's events for the frame. Returns the stop. */
  followStudioEvent(event: string, deliver: (payload: unknown) => void): () => void;
  /** The frame set its navigation. */
  nav(next: DoorNav): void;
  /** The frame marked a row of its navigation as selected, or none. */
  navSelected(id: string | null): void;
  /** Open a web address in the system's browser, once the person agreed. Answers whether it opened. */
  openLink(url: string): Promise<boolean>;
};

export type DoorHostOptions = {
  /** Hand the frame one message. */
  post: (message: Record<string, unknown>) => void;
  call: (method: string, params: unknown) => Promise<StudioExtensionCallAnswer>;
  client: DoorHostClient;
  theme: () => ExtensionFrameTheme;
  locale: string;
  onReady: (atEpochMs: number) => void;
  onFailed: (message: string) => void;
  /** The frame's document unloaded, or a second one loaded: whatever loads next must not inherit the bridge. */
  onLeft: () => void;
  now?: () => number;
};

export type DoorHost = {
  /** One message from the WebView's page, as the JSON it sent. */
  receive(text: string): void;
  sendTheme(): void;
  push(topic: string, payload?: unknown): void;
  /** The person chose a row of the door's navigation. */
  select(id: string): void;
  /** The person chose the row that makes a new one. */
  create(): void;
  /** The person chose an action from a row's menu. */
  menu(id: string, action: string): void;
  dispose(): void;
};

const RETRYABLE = new Set(["rate_limited", "unavailable", "timeout"]);
/** Past this, a message is not even read: four times the budget, since JSON spells bytes out longer than they are. */
const MAX_TEXT = 4 * 64 * 1024;

type Envelope = { se?: unknown; kind?: unknown; id?: unknown; method?: unknown; params?: unknown; event?: unknown; payload?: unknown; door?: unknown };

export function createDoorHost(options: DoorHostOptions): DoorHost {
  const budget = createExtensionFrameBudget();
  const now = options.now ?? Date.now;
  const waiting = new Set<number>();
  const cancelled = new Set<number>();
  const followed = new Map<string, () => void>();
  // The list's presses that came before the frame was ready, sent once it is.
  let greeted = false;
  const held: [string, unknown][] = [];
  let alive = true;
  const words = copy.modules.extensionFrameHost;

  const post = (message: Record<string, unknown>) => {
    if (alive) options.post({ se: EXTENSION_FRAME_PROTOCOL, ...message });
  };
  const answer = (id: number, outcome: { result: unknown } | { code: string; message: string }) => {
    waiting.delete(id);
    if (cancelled.delete(id)) return;
    if ("result" in outcome) post({ kind: "res", id, result: outcome.result });
    else
      post({
        kind: "res",
        id,
        error: { code: outcome.code, message: outcome.message.slice(0, 8192), retryable: RETRYABLE.has(outcome.code) },
      });
  };
  const event = (name: string, payload: unknown) => post({ kind: "evt", event: name, payload });
  const press = (name: string, payload: unknown) => {
    if (greeted) event(name, payload);
    else held.push([name, payload]);
  };

  /** A client method that the desktop admitted, carried out here. */
  async function carryOut(method: string, params: unknown): Promise<unknown> {
    const given = (params ?? {}) as Record<string, unknown>;
    if (method === "toast") {
      options.client.toast(given);
      return { ok: true };
    }
    if (method === "doors.open") return { opened: typeof given.id === "string" && options.client.openDoor(given.id) };
    // The address was checked before the desktop was asked (`request`).
    if (method === "links.open") return { opened: await options.client.openLink(given.url as string) };
    if (method === "events.subscribe") {
      const name = given.event;
      if (typeof name !== "string") throw new Error(words.eventsSubscribeTakesAnEvent);
      if (!followed.has(name))
        followed.set(
          name,
          options.client.followStudioEvent(name, (payload) => event(EXTENSION_FRAME_EVENTS.studio, { event: name, payload })),
        );
      return { ok: true };
    }
    // The phone has no tabs to bring a chat or a file forward in.
    if (method === "tabs.focus") return { focused: false };
    // A quote goes into a chat only from a press, which the phone cannot see inside the frame.
    if (method === "chat.quote") return { quoted: false };
    if (method === DOOR_NAV.set) {
      const nav = readDoorNav(given);
      if (!nav) throw new Error(copy.phone.doors.navSetTakesItems);
      options.client.nav(nav);
      return { ok: true };
    }
    if (method === DOOR_NAV.select) {
      const id = given.id;
      if (id !== null && typeof id !== "string") throw new Error(copy.phone.doors.navSelectTakesAnId);
      options.client.navSelected(id);
      return { ok: true };
    }
    // `chat.draft` opens the desktop's composer, which the phone does not have.
    if (method === "chat.draft") throw new Error(copy.phone.doors.noChatDraft);
    throw new Error(words.isNotCarriedOutIn(method));
  }

  async function request(id: number, method: string, params: unknown): Promise<void> {
    if (method === "links.open") {
      const url = params !== null && typeof params === "object" ? (params as { url?: unknown }).url : undefined;
      if (!isExtensionFrameWebLink(url)) return answer(id, { code: "invalid_params", message: words.linksOpenTakesAWebAddress });
    }
    const answered = await options.call(method, params);
    if (!answered.ok) return answer(id, { code: answered.code, message: answered.message });
    if (extensionFrameMethod(method)?.runs !== "client") return answer(id, { result: answered.result });
    // The door may have closed while the desktop was asked: a link or a toast
    // must not appear for a door that is gone.
    if (!alive) return;
    try {
      answer(id, { result: await carryOut(method, params) });
    } catch (error) {
      answer(id, { code: "invalid_params", message: error instanceof Error ? error.message : String(error) });
    }
  }

  const epoch = (payload: unknown): number | null => {
    const at = (payload as { at?: unknown } | null)?.at;
    return typeof at === "number" && Number.isFinite(at) ? at : null;
  };

  return {
    receive(text) {
      if (!alive || typeof text !== "string" || text.length > MAX_TEXT) return;
      let message: Envelope;
      try {
        message = JSON.parse(text) as Envelope;
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      if (message.door === "left") {
        alive = false;
        options.onLeft();
        return;
      }
      if (message.se !== EXTENSION_FRAME_PROTOCOL) return;
      const id = Number.isSafeInteger(message.id) ? (message.id as number) : null;
      const refused = budget.admit(now(), extensionFrameMessageBytes(message));
      if (refused) {
        if (message.kind === "req" && id !== null)
          answer(id, { code: refused, message: refused === "too_large" ? words.messageTooLarge : words.tooManyMessages });
        return;
      }
      if (message.kind === "req" && id !== null && typeof message.method === "string") {
        waiting.add(id);
        void request(id, message.method, message.params).catch((error: unknown) =>
          answer(id, { code: "unavailable", message: error instanceof Error ? error.message : String(error) }),
        );
      } else if (message.kind === "cancel" && id !== null) {
        if (waiting.has(id)) cancelled.add(id);
      } else if (message.kind === "evt") {
        if (message.event === EXTENSION_FRAME_EVENTS.ready) {
          event(EXTENSION_FRAME_EVENTS.hello, { theme: options.theme(), locale: options.locale, client: "phone" });
          greeted = true;
          for (const [name, payload] of held.splice(0)) event(name, payload);
        } else if (message.event === EXTENSION_FRAME_EVENTS.surfaceReady) {
          const at = epoch(message.payload);
          if (at !== null) options.onReady(at);
        } else if (message.event === EXTENSION_FRAME_EVENTS.leaving) {
          alive = false;
          options.onLeft();
        } else if (message.event === EXTENSION_FRAME_EVENTS.failed) {
          const said = (message.payload as { message?: unknown } | null)?.message;
          options.onFailed(typeof said === "string" ? said.slice(0, 500) : words.theExtensionCouldNotDraw);
        }
      }
    },
    sendTheme() {
      event(EXTENSION_FRAME_EVENTS.theme, options.theme());
    },
    push(topic, payload) {
      event(EXTENSION_FRAME_EVENTS.push, payload === undefined ? { topic } : { topic, payload: payload as JsonValue });
    },
    select(id) {
      press(DOOR_NAV.events.select, { id });
    },
    create() {
      press(DOOR_NAV.events.create, {});
    },
    menu(id, action) {
      press(DOOR_NAV.events.menu, { id, action });
    },
    dispose() {
      alive = false;
      for (const stop of followed.values()) stop();
      followed.clear();
    },
  };
}

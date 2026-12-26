import {
  CONVERSATION_PROTOCOL_MIN_SUPPORTED,
  CONVERSATION_PROTOCOL_VERSION,
} from "../../../packages/conversation-protocol/src/public";
import {
  STUDIO_CAPABILITIES,
  STUDIO_PROTOCOL_MIN_SUPPORTED,
  STUDIO_PROTOCOL_VERSION,
  studioIncompatibility,
  type StudioProtocolWindow,
  type StudioScope,
} from "../../../packages/studio-protocol/src/public";
import type { StudioWebSocketConstructor } from "../../../packages/client-runtime/src/public";

// A paired desktop's Studio, as the phone's suite meets it: its ticket route
// (the device token buys a ticket good once) and its Studio socket speaking
// the real frames, with the answers a test gives per method. What the phone
// sends is kept for the test to read.

type Answer = unknown | { error: { code: string; message: string } };

export type FakeDesktopStudio = {
  fetchImpl: typeof fetch;
  WebSocket: StudioWebSocketConstructor;
  /** Every request, in order: the method and its params. The one ping by which the phone reads the clock, as each socket opens, is left out. */
  requests: Array<{ method: string; params: Record<string, unknown> }>;
  /** Every ticket request's headers. */
  ticketHeaders: Array<Record<string, string>>;
  /** Every ticket request's body, as sent. */
  ticketBodies: Array<Record<string, unknown>>;
  /** Every socket's URL. */
  socketUrls: string[];
  /** The URLs of the sockets that are open now. */
  openSockets(): string[];
  /** Drop every open socket, as a backgrounded phone's are. */
  cut(): void;
  /** The push topics followed now, by subscription id. */
  subscriptions: Map<string, string>;
  /** Say something on a push topic to whoever follows it. */
  push(topic: string, payload: unknown): void;
  /** Every chat followed (`conversation.session`), in order: its params and the cursor it resumed from. */
  follows: Array<{ params: Record<string, unknown>; cursor?: { afterSeq: number; generation: string } }>;
  /** Send a frame of a followed chat to every subscription to it now. */
  frame(frame: Record<string, unknown>): void;
  /** Refuse the follows open now (`subFailed`). */
  refuseFollows(refusal: { code: string; message: string; retryable: boolean; retryAfterMs?: number }): void;
  /** Say goodbye on every open socket, as a revoked pairing is told. */
  bye(code: string, message: string): void;
};

export function fakeDesktopStudio(input: {
  /**
   * What it answers to each request. `carried` is the environment id of the
   * server that the request was carried to, which the socket's path names,
   * or null for a request to the desktop's own Studio.
   */
  answer: (method: string, params: Record<string, unknown>, carried: string | null) => Answer | Promise<Answer>;
  scopes?: StudioScope[];
  /** Whether the grant is the owner's own, as a pairing with `machine:operate` is. */
  owner?: boolean;
  /** The environment id that its welcome names; `env-mac-mini` unless given. */
  environmentId?: string;
  /** How far its clock is ahead of the phone's, in ms, as its answer to a ping says; none unless given. */
  clockAhead?: number;
  /** The status the ticket route answers with; 200 unless given. */
  ticketStatus?: () => number;
  /**
   * A ticket that names a server that the desktop carries devices to
   * (`environmentId`), in a chat container, a WSL distribution or on an SSH
   * machine: what the desktop answers. Absent, it answers as for its own
   * Studio.
   */
  container?: (environmentId: string) => { status: number; message?: string };
  /**
   * The protocol window its Studio speaks; the phone's unless given. A hello
   * outside it is closed as the desktop closes one: `bye`
   * `unsupported_protocol_version`, naming this window.
   */
  window?: StudioProtocolWindow;
  /** What its chats serve (`conversation.capabilities` in its welcome). */
  conversationCapabilities?: string[];
  /** Studio capabilities it leaves out of its welcome, as a host that does not serve them does. */
  withoutCapabilities?: string[];
  /** A chat followed: the frames it answers with at once (a snapshot or the missed events, then a fence). */
  follow?: (
    params: Record<string, unknown>,
    cursor: { afterSeq: number; generation: string } | undefined,
  ) => Array<Record<string, unknown>>;
}): FakeDesktopStudio {
  const requests: FakeDesktopStudio["requests"] = [];
  const ticketHeaders: FakeDesktopStudio["ticketHeaders"] = [];
  const ticketBodies: FakeDesktopStudio["ticketBodies"] = [];
  const socketUrls: string[] = [];
  type Open = {
    url: string;
    drop(): void;
    push(topic: string, payload: unknown): void;
    frame(frame: Record<string, unknown>): void;
    refuse(refusal: Record<string, unknown>): void;
    bye(code: string, message: string): void;
  };
  const open = new Set<Open>();
  const follows: FakeDesktopStudio["follows"] = [];
  const subscriptions = new Map<string, string>();
  let minted = 0;

  const fetchImpl = (async (_url: string, init: { headers: Record<string, string>; body?: string }) => {
    ticketHeaders.push(init.headers);
    const sent = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
    ticketBodies.push(sent);
    const environmentId = typeof sent.environmentId === "string" ? sent.environmentId : null;
    const carried = environmentId && input.container ? input.container(environmentId) : null;
    if (carried && carried.status !== 200) {
      const refusal = { error: { code: "environment_unknown", message: carried.message ?? "No." } };
      return { ok: false, status: carried.status, json: async () => refusal };
    }
    if (carried && environmentId)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ticket: `mctk_${++minted}`, studioPath: `/tailnet/v1/environments/${environmentId}/studio` }),
      };
    const status = input.ticketStatus?.() ?? 200;
    const body =
      status === 200
        ? { ticket: `mctk_${++minted}`, path: "/tailnet/v1/stream", studioPath: "/tailnet/v1/studio" }
        : { error: { code: "unauthorized", message: "No." } };
    return { ok: status === 200, status, json: async () => body };
  }) as unknown as typeof fetch;

  class FakeSocket {
    readyState = 0;
    private listeners: Record<string, Array<(event: never) => void>> = {};
    private ticket: string;
    /** The carried server's environment id, from the socket's path, or null for the desktop's own Studio. */
    private carried: string | null;
    constructor(url: string) {
      socketUrls.push(url);
      const opened = new URL(url);
      this.ticket = opened.searchParams.get("ticket") ?? "";
      this.carried = /^\/tailnet\/v1\/environments\/([^/]+)\/studio$/u.exec(opened.pathname)?.[1] ?? null;
      const handle: Open = {
        url,
        drop: () => this.close(1006, "cut"),
        push: (topic: string, payload: unknown) => {
          for (const [id, followed] of this.followed) if (followed === topic) this.reply({ t: "push", sub: id, payload });
        },
        frame: (frame) => {
          for (const [id, followed] of this.followed)
            if (followed === "conversation.session") this.reply({ t: "frame", sub: id, frame });
        },
        refuse: (refusal) => {
          for (const [id, followed] of [...this.followed])
            if (followed === "conversation.session") {
              this.followed.delete(id);
              this.reply({ t: "subFailed", sub: id, ...refusal });
            }
        },
        bye: (code, message) => {
          this.reply({ t: "bye", code, message });
          setTimeout(() => this.close(1000, message), 1);
        },
      };
      open.add(handle);
      setTimeout(() => {
        this.readyState = 1;
        this.emit("open", {});
      }, 0);
      this.handle = handle;
    }
    private handle: Open;
    private followed = new Map<string, string>();
    private readClock = false;
    addEventListener(type: string, listener: (event: never) => void) {
      (this.listeners[type] ??= []).push(listener);
    }
    private emit(type: string, event: unknown) {
      for (const listener of this.listeners[type] ?? []) listener(event as never);
    }
    private reply(frame: unknown) {
      setTimeout(() => this.emit("message", { data: JSON.stringify(frame) }), 0);
    }
    send(text: string) {
      const frame = JSON.parse(text) as Record<string, unknown>;
      if (frame.t === "hello") {
        const auth = frame.auth as { token?: string };
        if (auth.token !== this.ticket) {
          this.reply({ t: "bye", code: "unauthorized", message: "Wrong ticket." });
          return;
        }
        const window = input.window ?? { protocolVersion: STUDIO_PROTOCOL_VERSION, minProtocolVersion: STUDIO_PROTOCOL_MIN_SUPPORTED };
        const refused = studioIncompatibility(window, frame as StudioProtocolWindow);
        if (refused) {
          this.reply({ t: "bye", code: "unsupported_protocol_version", message: refused.message, ...window });
          setTimeout(() => this.close(1000, refused.message), 1);
          return;
        }
        this.reply({
          t: "welcome",
          ...window,
          server: { name: "BuildDog", version: "9.9.9" },
          environment: { id: this.carried ?? input.environmentId ?? "env-mac-mini", hostKind: "local", os: "darwin", arch: "arm64" },
          capabilities: STUDIO_CAPABILITIES.filter((name) => !input.withoutCapabilities?.includes(name)),
          conversation: {
            protocolVersion: CONVERSATION_PROTOCOL_VERSION,
            minProtocolVersion: CONVERSATION_PROTOCOL_MIN_SUPPORTED,
            capabilities: input.conversationCapabilities ?? [],
          },
          grant: {
            clientId: "tailnet:device-1",
            name: "android-phone",
            owner: input.owner ?? false,
            scopes: input.scopes ?? ["conversation:read", "conversation:operate", "conversation:create", "workspaces:read"],
            ceiling: "bypass",
          },
        });
        return;
      }
      if (frame.t === "sub") {
        this.followed.set(frame.id as string, frame.topic as string);
        subscriptions.set(frame.id as string, frame.topic as string);
        if (frame.topic === "conversation.session") {
          const params = (frame.params ?? {}) as Record<string, unknown>;
          const cursor = frame.cursor as { afterSeq: number; generation: string } | undefined;
          follows.push({ params, ...(cursor ? { cursor } : {}) });
          for (const answer of input.follow?.(params, cursor) ?? [])
            this.reply({ t: "frame", sub: frame.id, frame: { key: params.key, ...answer } });
        }
        return;
      }
      if (frame.t === "unsub") {
        this.followed.delete(frame.id as string);
        subscriptions.delete(frame.id as string);
        return;
      }
      if (frame.t === "req") {
        const method = frame.method as string;
        const params = (frame.params ?? {}) as Record<string, unknown>;
        if (method === "server.ping" && !this.readClock) {
          this.readClock = true;
          this.reply({ t: "res", id: frame.id, ok: true, result: { at: Date.now() + (input.clockAhead ?? 0) } });
          return;
        }
        requests.push({ method, params });
        void Promise.resolve(input.answer(method, params, this.carried)).then((answer) => {
          const refused = answer && typeof answer === "object" && "error" in (answer as object);
          this.reply(
            refused
              ? { t: "res", id: frame.id, ok: false, error: (answer as { error: unknown }).error }
              : { t: "res", id: frame.id, ok: true, result: answer },
          );
        });
      }
    }
    close(code = 1000, reason = "") {
      if (this.readyState === 3) return;
      this.readyState = 3;
      open.delete(this.handle);
      setTimeout(() => this.emit("close", { code, reason }), 0);
    }
  }

  return {
    fetchImpl,
    WebSocket: FakeSocket as unknown as StudioWebSocketConstructor,
    requests,
    ticketHeaders,
    ticketBodies,
    socketUrls,
    openSockets: () => [...open].map((socket) => socket.url),
    cut: () => {
      for (const socket of [...open]) socket.drop();
    },
    subscriptions,
    push: (topic, payload) => {
      for (const socket of open) socket.push(topic, payload);
    },
    follows,
    frame: (frame) => {
      for (const socket of open) socket.frame(frame);
    },
    refuseFollows: (refusal) => {
      for (const socket of open) socket.refuse(refusal);
    },
    bye: (code, message) => {
      for (const socket of [...open]) socket.bye(code, message);
    },
  };
}

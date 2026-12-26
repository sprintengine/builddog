import type {
  ComputerDestination,
  ComputerFrame,
  ComputerInput,
  ComputerView,
  HomeMachineState,
  Resident,
  ResidentLook,
  ResidentRoutine,
  ResidentSchedule,
  ResidentComputerCheck,
  ResidentsSnapshot,
  StudioWelcomeFrame,
} from "../../../packages/studio-protocol/src/public";
import {
  STUDIO_HOME_MACHINE_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
  studioGrantAllows,
  studioGrantAllowsTopic,
} from "../../../packages/studio-protocol/src/public";
import type { StudioClient } from "../../../packages/client-runtime/src/public";
import { createDesktopConversationsApi, type ConversationThread } from "./desktopConversations";
import { newCommandId } from "./commandId";
import {
  desktopStudio,
  desktopWelcome,
  onDesktopStudioBack,
  onDesktopWelcome,
  studioFailure,
  studioTargetOf,
  watchDesktopStudio,
  type DesktopStudioOptions,
  type DesktopTarget,
} from "./desktopStudio";
import type { ApiResult } from "./types";
import { copy } from "../../../src/shared/copy";

// The person's long-lived agents (docs/design/long-lived-agents.md), as the
// phone reaches them. Who they are and what wakes them is asked of each paired
// desktop (`residents.*`). Their chats and their browser are on the server in
// the container that they share, which the desktop carries the phone to as it
// does for any chat container (`DesktopTarget.container`).

/**
 * Whether a desktop, by its welcome, serves its agents to this pairing. They
 * are signed in to the person's own accounts, so a pairing that is not the
 * owner's own device is refused them.
 */
export function residentsOffered(welcome: Pick<StudioWelcomeFrame, "capabilities" | "grant"> | null): boolean {
  return (
    !!welcome &&
    welcome.capabilities.includes(STUDIO_RESIDENTS_CAPABILITY) &&
    studioGrantAllows(welcome.grant, "residents.list") &&
    studioGrantAllowsTopic(welcome.grant, "residents.changed")
  );
}

/** What one desktop has for the Dog bots screens. */
export type DesktopAgents = {
  /** Null until the desktop has said, and where it does not offer them. */
  residents: ResidentsSnapshot | null;
  /** The home machine as this desktop knows it: null while none is chosen, undefined before it has said. */
  home?: HomeMachineState["home"];
  /** How the phone reaches it: `asking` before the first answer, and `away` when it does not answer. */
  reach: "asking" | "up" | "away";
};

const NO_AGENTS: DesktopAgents = { residents: null, reach: "asking" };

/** How long a dropped connection may take to come back before the desktop counts as away. */
const AWAY_AFTER_MS = 5_000;

type Feed = { value: DesktopAgents; listeners: Set<() => void>; stop: (() => void) | null };
const feeds = new Map<string, Feed>();

function feedOf(target: DesktopTarget): Feed {
  const key = `${target.baseUrl}\n${target.deviceToken}`;
  let feed = feeds.get(key);
  if (!feed) {
    feed = { value: NO_AGENTS, listeners: new Set(), stop: null };
    feeds.set(key, feed);
  }
  return feed;
}

/** What was last heard from a desktop. The same object until something changes. */
export function desktopAgents(target: DesktopTarget): DesktopAgents {
  return feedOf(target).value;
}

/**
 * Hear each change to a desktop's agents, until the returned stop is called.
 * Every screen that watches one desktop shares one subscription, and what was
 * last heard is kept, so that a screen opened next draws at once.
 */
export function watchDesktopAgents(
  target: DesktopTarget,
  listener: () => void,
  options: DesktopStudioOptions = {},
): () => void {
  const feed = feedOf(target);
  feed.listeners.add(listener);
  feed.stop ??= startFeed(target, feed, options);
  return () => {
    feed.listeners.delete(listener);
    if (feed.listeners.size > 0) return;
    feed.stop?.();
    feed.stop = null;
  };
}

function startFeed(target: DesktopTarget, feed: Feed, options: DesktopStudioOptions): () => void {
  const studio = studioTargetOf(target);
  let stopped = false;
  let stopTopic: (() => void) | null = null;
  let stopHome: (() => void) | null = null;
  let goesAway: ReturnType<typeof setTimeout> | undefined;
  /** Counts what the desktop pushed, so that a slower answer to a read never replaces something newer. */
  let pushes = 0;
  let homePushes = 0;
  const set = (change: Partial<DesktopAgents>) => {
    if (stopped) return;
    feed.value = { ...feed.value, ...change };
    for (const listener of [...feed.listeners]) listener();
  };
  const readHome = async (client: StudioClient) => {
    const { welcome } = client;
    // A desktop from before the home machine has none chosen.
    if (!client.supports(STUDIO_HOME_MACHINE_CAPABILITY) || !studioGrantAllows(welcome.grant, "homeMachine.state"))
      return set({ home: null });
    stopHome ??= client.subscribe("homeMachine.changed", {}, {
      onPayload: ({ home }) => {
        homePushes += 1;
        set({ home });
      },
      onEnd: () => {
        stopHome = null;
      },
    });
    const before = homePushes;
    const { home } = await client.rpc["homeMachine.state"]({});
    if (homePushes === before) set({ home });
  };
  const read = async () => {
    const client = await desktopStudio(studio, options);
    if (stopped) return;
    if (feed.value.reach !== "up") set({ reach: "up" });
    readHome(client).catch(() => undefined);
    if (!residentsOffered(client.welcome)) {
      stopTopic?.();
      stopTopic = null;
      if (feed.value.residents) set({ residents: null });
      return;
    }
    stopTopic ??= client.subscribe("residents.changed", {}, {
      onPayload: (snapshot) => {
        pushes += 1;
        set({ residents: snapshot });
      },
      // A connection that closed for good is made again by the next read.
      onEnd: () => {
        stopTopic = null;
      },
    });
    const before = pushes;
    const snapshot = await client.rpc["residents.list"]({});
    if (pushes === before) set({ residents: snapshot });
  };
  // A desktop that cannot be read keeps what it last said. Its next welcome reads it again.
  const follow = () =>
    void read().catch(() => {
      if (!desktopWelcome(studio)) set({ reach: "away" });
    });
  const stopState = watchDesktopStudio(studio, (state) => {
    clearTimeout(goesAway);
    if (state === "open") {
      if (feed.value.reach === "away") set({ reach: "up" });
    } else if (!stopped) goesAway = setTimeout(() => set({ reach: "away" }), AWAY_AFTER_MS);
  });
  const stopWelcome = onDesktopWelcome(studio, follow);
  const stopBack = onDesktopStudioBack(studio, follow);
  follow();
  return () => {
    stopped = true;
    stopWelcome();
    stopBack();
    stopState();
    clearTimeout(goesAway);
    stopTopic?.();
    stopHome?.();
  };
}

async function answered<T>(work: () => Promise<T>): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const { errorCode, message } = studioFailure(error);
    return { ok: false, errorCode, message };
  }
}

export type ResidentChoice = { name: string; look: ResidentLook; painting: string };

export type ResidentsApi = {
  /** Whether the computer that they share could run on that desktop now. */
  checkComputer(): Promise<ApiResult<ResidentComputerCheck>>;
  create(choice: ResidentChoice & { job?: string }): Promise<ApiResult<Resident>>;
  update(id: string, choice: ResidentChoice): Promise<ApiResult<Resident>>;
  delete(id: string): Promise<ApiResult<unknown>>;
  /** Wake the computer and make the chat if there is none. It answers once the chat can be opened. */
  open(id: string): Promise<ApiResult<Resident>>;
  /** Wake the computer for a chat that is open, and make nothing: a chat that went with a deleted computer stays gone. */
  wake(id: string): Promise<ApiResult<unknown>>;
  seen(id: string): Promise<ApiResult<unknown>>;
  saveRoutine(routine: {
    id?: string;
    residentId: string;
    title: string;
    prompt: string;
    schedule: ResidentSchedule;
  }): Promise<ApiResult<ResidentRoutine>>;
  pauseRoutine(id: string, paused: boolean): Promise<ApiResult<ResidentRoutine>>;
  runRoutine(id: string): Promise<ApiResult<unknown>>;
  deleteRoutine(id: string): Promise<ApiResult<unknown>>;
  /** What the person typed for a key that it waits for: it goes to the desktop and nowhere else. */
  saveKey(id: string, name: string, value: string): Promise<ApiResult<unknown>>;
  /** Turn down a key that it waits for, or forget one that it holds. */
  forgetKey(id: string, name: string): Promise<ApiResult<unknown>>;
  /** Let it write to a chat with full access that it asked about. */
  allowChat(id: string, chat: string): Promise<ApiResult<unknown>>;
  /** Say no to that, or take a yes back. */
  forbidChat(id: string, chat: string): Promise<ApiResult<unknown>>;
};

/** What the phone asks of a desktop about its agents. */
export function createResidentsApi(target: DesktopTarget, options: DesktopStudioOptions = {}): ResidentsApi {
  const studio = studioTargetOf(target);
  const rpc = async () => (await desktopStudio(studio, options)).rpc;
  const command = <P extends object>(params: P) => ({ ...params, commandId: newCommandId() });
  return {
    checkComputer: () => answered(async () => (await rpc())["residents.computer.check"]({})),
    create: (choice) => answered(async () => (await (await rpc())["residents.create"](command(choice))).resident),
    update: (id, choice) =>
      answered(async () => (await (await rpc())["residents.update"](command({ id, ...choice }))).resident),
    delete: (id) => answered(async () => (await rpc())["residents.delete"](command({ id }))),
    open: (id) => answered(async () => (await (await rpc())["residents.open"](command({ id }))).resident),
    wake: (id) =>
      answered(async () => {
        const desktop = await rpc();
        const { residents } = await desktop["residents.list"]({});
        if (residents.find((resident) => resident.id === id)?.chat) await desktop["residents.open"](command({ id }));
      }),
    seen: (id) => answered(async () => (await rpc())["residents.seen"](command({ id }))),
    saveRoutine: (routine) =>
      answered(async () => (await (await rpc())["residents.routine.save"](command(routine))).routine),
    pauseRoutine: (id, paused) =>
      answered(async () => (await (await rpc())["residents.routine.pause"](command({ id, paused }))).routine),
    runRoutine: (id) => answered(async () => (await rpc())["residents.routine.run"](command({ id }))),
    deleteRoutine: (id) => answered(async () => (await rpc())["residents.routine.delete"](command({ id }))),
    saveKey: (id, name, value) =>
      answered(async () => (await rpc())["residents.key.save"](command({ id, name, value }))),
    forgetKey: (id, name) => answered(async () => (await rpc())["residents.key.forget"](command({ id, name }))),
    allowChat: (id, chat) => answered(async () => (await rpc())["residents.chat.allow"](command({ id, chat }))),
    forbidChat: (id, chat) => answered(async () => (await rpc())["residents.chat.forbid"](command({ id, chat }))),
  };
}

/**
 * An agent's chat, found in the list of the server in the container. The
 * caller holds that connection (`holdCarriedWhileInFront`).
 */
export function readResidentThread(
  container: DesktopTarget,
  chat: { workspaceId: string; agentId: string },
  options: DesktopStudioOptions = {},
): Promise<ApiResult<ConversationThread>> {
  return answered(async () => {
    const threads = await createDesktopConversationsApi(container, options).list();
    const thread = threads.find(
      (candidate) => candidate.workspaceId === chat.workspaceId && candidate.agentId === chat.agentId,
    );
    if (!thread) throw new Error(copy.phone.residents.chat.notListedYet);
    return thread;
  });
}

export type ComputerApi = {
  take(): Promise<ApiResult<ComputerView>>;
  handBack(): Promise<ApiResult<ComputerView>>;
  input(events: ComputerInput[]): Promise<ApiResult<unknown>>;
  navigate(to: ComputerDestination): Promise<ApiResult<ComputerView>>;
};

/** One agent's tab of the browser, on the server in the container. */
export function createComputerApi(
  container: DesktopTarget,
  resident: string,
  options: DesktopStudioOptions = {},
): ComputerApi {
  const rpc = async () => (await desktopStudio(container, options)).rpc;
  return {
    take: () => answered(async () => (await rpc())["computer.take"]({ resident })),
    handBack: () => answered(async () => (await rpc())["computer.handBack"]({ resident })),
    input: (events) => answered(async () => (await rpc())["computer.input"]({ resident, events })),
    navigate: (to) => answered(async () => (await rpc())["computer.navigate"]({ resident, to })),
  };
}

/**
 * Follow an agent's tab: how it stands, and pictures of it no wider than
 * `maxWidth` when that is given. The next picture comes only after `seen` was
 * called with the last one's number, so a slow phone shows the present.
 */
export function watchComputer(
  container: DesktopTarget,
  resident: string,
  handlers: { onView(view: ComputerView): void; onFrame?(frame: ComputerFrame): void; maxWidth?: number },
  options: DesktopStudioOptions = {},
): { seen(seq: number): void; stop(): void } {
  let stopped = false;
  // The client that this watch is subscribed on, while it lasts.
  let attached: StudioClient | null = null;
  let stops: (() => void)[] = [];
  let pushes = 0;
  const readView = () => {
    const before = pushes;
    void desktopStudio(container, options)
      .then((client) => client.rpc["computer.state"]({ resident }))
      .then((view) => {
        if (!stopped && pushes === before) handlers.onView(view);
      })
      .catch(() => undefined);
  };
  const attach = () =>
    void desktopStudio(container, options)
      .then((client) => {
        if (stopped || attached === client) return;
        attached = client;
        const forget = () => {
          if (attached === client) attached = null;
        };
        client.closed.then(forget, forget);
        stops = [
          client.subscribe("computer.changed", { resident }, {
            onPayload: (view) => {
              pushes += 1;
              if (!stopped) handlers.onView(view);
            },
          }),
        ];
        const { onFrame, maxWidth } = handlers;
        if (onFrame && maxWidth !== undefined)
          stops.push(
            client.subscribe("computer.frames", { resident, maxWidth }, {
              onPayload: (frame) => {
                if (!stopped) onFrame(frame);
              },
            }),
          );
        readView();
      })
      .catch(() => undefined);
  attach();
  // A first connection that failed is not tried again by itself, and a client that closed for good does not come
  // back. The chat under the browser asks again until one opens, and its welcome is heard here.
  const stopWelcome = onDesktopWelcome(container, () => {
    if (!stopped && !attached) attach();
  });
  const stopBack = onDesktopStudioBack(container, readView);
  return {
    seen: (seq) => {
      if (stopped) return;
      void desktopStudio(container, options)
        .then((client) => client.rpc["computer.frameSeen"]({ resident, seq }))
        .catch(() => undefined);
    },
    stop: () => {
      stopped = true;
      stopWelcome();
      stopBack();
      for (const stop of stops) stop();
    },
  };
}

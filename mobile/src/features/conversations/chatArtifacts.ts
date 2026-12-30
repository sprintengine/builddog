import type { ArtifactRead, ArtifactsApi } from "../../api/artifacts";
import type { ConversationThread } from "../../api/desktopConversations";
import type { VisualCitation } from "../../components/document/visualComments";
import type { MobileSession } from "../../api/types";
import type { SharedPlaces, StudioArtifact, StudioArtifactFormat } from "../../../../packages/studio-protocol/src/public";
import type { ArtifactLink } from "../../../../packages/studio-protocol/src/chat-link";
import { visualCitation, type VisualPick } from "../../../../src/shared/visual-pick";
import type { QuoteSpot } from "../../../../src/shared/chat-quotes";
import { findAgentsAbove } from "../../../../src/shared/conversation/subagentPath";
import { copy } from "../../../../src/shared/copy";
import { chatMachinesOf } from "../doors/machineDoors";
import { namesChatAround, type ChatAround } from "./chatAround";
import { environmentOfRow } from "./containerChats";
import { machineChatDeviceId } from "./machineChats";
import { subagentThread, type SubagentChatParent } from "./subagentLogic";

// What a chat's agent made and named (`artifact.save`), as the phone holds
// it: one subscription for a chat however many of its cards are drawn, and
// each version read once. A version never changes after it is saved, so what
// was read of one, and the names a chat's artifacts had when they were last
// heard, outlive the screens that asked: a link in another chat is drawn with
// its mark at once, and a card that opens full screen is not read again.
//
// No React Native here, so the regression suite drives it under Node.

const words = copy.panels.agentChat.artifacts;

/** How long a chat's artifacts are followed after their last reader: a row that scrolls away and back asks nothing again. */
export const ARTIFACTS_LINGER_MS = 15_000;
/** The most versions kept read, over every chat. A page's source is up to 256 KB; a picture is only its file's address. */
const MAX_READ = 24;
/** The most chats whose artifacts' names are kept. */
const MAX_KNOWN = 64;

/** The chat that owns an artifact, under the id that the phone reaches it by (its desktop's, a machine's or a container's). */
export type ArtifactChat = { deviceId: string; workspaceId: string; agentId: string };

const chatId = ({ deviceId, workspaceId, agentId }: ArtifactChat) => JSON.stringify([deviceId, workspaceId, agentId]);

const reads = new Map<string, ArtifactRead & { ok: true }>();
const known = new Map<string, readonly StudioArtifact[]>();
const listeners = new Set<() => void>();

function keep<T>(held: Map<string, T>, id: string, value: T, most: number): void {
  held.delete(id);
  held.set(id, value);
  if (held.size > most) held.delete(held.keys().next().value!);
}

/** Keeps what a chat's artifacts were when they were last heard, for whoever draws one by its name. */
export function noteArtifacts(chat: ArtifactChat, artifacts: readonly StudioArtifact[]): void {
  keep(known, chatId(chat), artifacts, MAX_KNOWN);
  for (const listener of [...listeners]) listener();
}

/** A chat's artifacts as they were last heard, or null for a chat that was not asked. */
export const knownArtifacts = (chat: ArtifactChat): readonly StudioArtifact[] | null => known.get(chatId(chat)) ?? null;

export function onKnownArtifacts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** One chat's artifacts: the list, followed while something listens, and each version's content. */
export type ChatArtifacts = {
  chat: ArtifactChat;
  /** What the chat has, or null until its server has said. */
  list(): readonly StudioArtifact[] | null;
  subscribe(listener: () => void): () => void;
  /** A version that is already on the phone, to draw at once. */
  held(artifactId: string, version: number): ArtifactRead | null;
  read(artifactId: string, version: number): Promise<ArtifactRead>;
};

export function createChatArtifacts(api: ArtifactsApi, chat: ArtifactChat): ChatArtifacts {
  const key = { workspaceId: chat.workspaceId, agentId: chat.agentId };
  const heard = new Set<() => void>();
  const reading = new Map<string, Promise<ArtifactRead>>();
  let list: readonly StudioArtifact[] | null = null;
  let stop: (() => void) | null = null;
  let linger: ReturnType<typeof setTimeout> | null = null;
  const idOf = (artifactId: string, version: number) => `${chatId(chat)}\n${artifactId}@${version}`;
  return {
    chat,
    list: () => list,
    subscribe(listener) {
      heard.add(listener);
      if (linger) clearTimeout(linger);
      linger = null;
      stop ??= api.follow(key, (artifacts) => {
        list = artifacts;
        noteArtifacts(chat, artifacts);
        for (const each of [...heard]) each();
      });
      return () => {
        heard.delete(listener);
        if (heard.size || linger) return;
        linger = setTimeout(() => {
          linger = null;
          stop?.();
          stop = null;
        }, ARTIFACTS_LINGER_MS);
        // Under Node, a linger does not keep a test run alive.
        (linger as unknown as { unref?: () => void }).unref?.();
      };
    },
    held: (artifactId, version) => reads.get(idOf(artifactId, version)) ?? null,
    read(artifactId, version) {
      const id = idOf(artifactId, version);
      const held = reads.get(id);
      if (held) return Promise.resolve(held);
      const under = reading.get(id);
      if (under) return under;
      const read = api.read(key, artifactId, version).then((done) => {
        reading.delete(id);
        // One that failed is asked for again by the next that wants it.
        if (done.ok) keep(reads, id, done, MAX_READ);
        return done;
      });
      reading.set(id, read);
      return read;
    },
  };
}

// ── What is drawn ──────────────────────────────────────────────────────────

/**
 * The version on screen. A picked version that is no longer kept, or none
 * picked, is the newest.
 */
export function shownVersion(
  artifact: Pick<StudioArtifact, "versions">,
  picked: number | null,
): number {
  return (artifact.versions.find((each) => each.version === picked) ?? artifact.versions[0])?.version ?? 1;
}

/**
 * The version that the full view starts on. The newest is not picked by its
 * number: whoever opened it wants the next one too, as the agent saves it.
 */
export const pickedAtOpen = (
  artifact: Pick<StudioArtifact, "versions"> | undefined,
  version: number | null | undefined,
): number | null => (version == null || version === artifact?.versions[0]?.version ? null : version);

/** How long a press that goes to the owning chat waits for its server to say which chat that is. */
const OWNER_WAIT_MS = 4_000;

/** The owner that is being looked for, or null when it is not found, or not soon. */
export const ownerInTime = (
  looking: Promise<ArtifactOwner | null> | null,
  ms = OWNER_WAIT_MS,
): Promise<ArtifactOwner | null> =>
  Promise.race([looking?.catch(() => null) ?? null, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

/** What tells one version's comments from another's, as the desktop's own of this name does. */
export function artifactContentKey(artifactId: string, version: number): string {
  // not-copy: this is a key that quotes of one drawing are compared by, and no person reads it.
  return `artifact:${artifactId}@${version}`;
}

/**
 * A comment on a place in one version, as the desktop's comment on it is
 * written: named "<title>, version N", and told from another version's by the
 * artifact and the version, never by its content (the desktop's
 * `artifactContentKey` writes the same words).
 */
export function artifactCitation(
  artifact: Pick<StudioArtifact, "id" | "title" | "format">,
  version: number,
  at: { spot: QuoteSpot; pick: VisualPick | null } | null,
  /** The reply that saved this very version, for Go to source. */
  turnId?: string | null,
): VisualCitation {
  return visualCitation(
    {
      content: artifactContentKey(artifact.id, version),
      name: words.named(artifact.title, version),
      kind: artifact.format === "picture" ? "picture" : "drawing",
      turnId: turnId ?? null,
    },
    at,
  );
}

// ── The full view, and where a link leads ──────────────────────────────────

/** What the full view is opened with. */
export type ArtifactTarget = ArtifactChat & {
  artifactId: string;
  /** The version to open on; the newest when absent. */
  version?: number;
  /** The reply that saved that version. */
  turnId?: string;
  /** What the owning chat is called, and the agent CLI it runs on, where the opener knows. */
  owner?: { name: string; cli: string | null };
  /** Opened from the owning chat itself, whose screen is right beneath: back to it is Back. */
  over?: boolean;
  /** For a sub-agent's artifact, the agents that it runs under, the chat's own first (`ArtifactLink.under`). */
  under?: string[];
  /** What the opener last knew of it, drawn while its chat's server answers. */
  title?: string;
  format?: StudioArtifactFormat;
};

/** What the phone knows of where chats are: the chats it lists, its paired desktops, and the machines they share. */
export type PhonePlaces = {
  rows: readonly { deviceId: string; environmentId?: string }[];
  sessions: readonly MobileSession[];
  shared: SharedPlaces | null;
};

/**
 * The id that the phone reaches an environment's chats by, or null when no
 * paired desktop is it or leads to it. Asked of the chats that are listed
 * first, which name where they are, then of the paired desktops, and then of
 * the machines that the desktops share.
 */
export function deviceIdOfEnvironment(environmentId: string, phone: PhonePlaces): string | null {
  const listed = phone.rows.find((row) => environmentOfRow(row) === environmentId);
  if (listed) return listed.deviceId;
  const paired = phone.sessions.filter((session) => session.status !== "revoked");
  const desktop = paired.find((session) => session.environmentId === environmentId);
  if (desktop) return desktop.deviceId;
  const through = paired.find((session) =>
    chatMachinesOf(phone.shared, session).some((machine) => machine.environmentId === environmentId),
  );
  return through ? machineChatDeviceId(through.deviceId, environmentId) : null;
}

/** What a chat is called where only its thread is known, as its row in the list is (`chatRowTitle`). */
export const chatThreadTitle = (thread: Pick<ConversationThread, "agentTitle" | "chatTitle" | "title">): string =>
  thread.agentTitle?.trim() || thread.chatTitle?.trim() || thread.title.trim() || words.chat;

/** The chat that owns an artifact, as its own screen is opened. */
export type ArtifactOwner = {
  thread: ConversationThread;
  parent?: SubagentChatParent;
  /** The machine that it runs on, where that is not the one that was asked: a project's thread elsewhere. */
  environmentId?: string;
};

/**
 * The owning chat, found on its own server for an artifact that was opened
 * from another chat. A sub-agent is in no list of chats, so it is reached from
 * the chat at the top, one agent at a time down `under`. Null when any of them
 * is no longer there. A project's thread on another machine ends the way down:
 * its own agents are that machine's to list.
 */
export async function findArtifactOwner(
  api: { list(): Promise<ConversationThread[]>; artifacts: Pick<ArtifactsApi, "subagents"> },
  target: Pick<ArtifactTarget, "workspaceId" | "agentId" | "under">,
): Promise<ArtifactOwner | null> {
  const threads = await api.list();
  const [top, ...below] = [...(target.under ?? []), target.agentId];
  const root = threads.find(
    (thread) => thread.agentId === top && (below.length > 0 || thread.workspaceId === target.workspaceId),
  );
  if (!root) return null;
  let owner: ArtifactOwner = { thread: root };
  for (const agentId of below) {
    const { thread } = owner;
    if (owner.environmentId) return null;
    const found = (await api.artifacts.subagents(thread)).find((subagent) => subagent.agentId === agentId);
    if (!found || found.elsewhere?.chatId === "") return null;
    const parent = { agentId: thread.agentId, name: chatThreadTitle(thread), main: thread === root };
    owner = {
      thread: subagentThread(found, thread),
      parent,
      ...(found.elsewhere ? { environmentId: found.elsewhere.environmentId } : {}),
    };
  }
  return owner;
}

/**
 * The chat that a press names by its own ids. A sub-agent is in no list of
 * chats, so its desktop is asked for the agents above it. Null when the chat
 * is no longer there.
 */
export async function findPressedChat(
  api: Parameters<typeof findArtifactOwner>[0],
  { workspaceId, agentId }: { workspaceId: string; agentId: string },
): Promise<ArtifactOwner | null> {
  const chats = (await api.list()).filter((thread) => thread.workspaceId === workspaceId);
  const listed = chats.find((thread) => thread.agentId === agentId);
  if (listed) return { thread: listed };
  const own = chats.map((thread) => thread.agentId);
  const under = await findAgentsAbove(own, (above) => api.artifacts.subagents({ workspaceId, agentId: above }), agentId);
  return under?.length ? findArtifactOwner(api, { workspaceId, agentId, under }) : null;
}

/**
 * What a link to an artifact opens, or null when its machine is not one that
 * this phone reaches. `around` is the chat that the link stands in, which the
 * phone reaches already.
 */
export function artifactLinkTarget(
  link: ArtifactLink,
  phone: PhonePlaces,
  around: ChatAround | null = null,
): ArtifactTarget | null {
  const deviceId = namesChatAround(link, around) ? around.deviceId : deviceIdOfEnvironment(link.environmentId, phone);
  return deviceId === null
    ? null
    : {
        deviceId,
        workspaceId: link.chatId,
        agentId: link.agentId,
        artifactId: link.artifactId,
        ...(link.under.length ? { under: link.under } : {}),
      };
}

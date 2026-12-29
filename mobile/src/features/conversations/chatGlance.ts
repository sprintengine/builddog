import type { ChatGlanceRead } from "../../api/desktopConversations";
import { formatTimestamp } from "../../components/formatTimestamp";
import type { StudioChatGlance, StudioChatGlanceState } from "../../../../packages/studio-protocol/src/followed";
import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// What a held link says of the chat or the artifact that it names: its title,
// and the one short line that the desktop shows under a resting pointer
// (`agentChat/LinkPreview.tsx`). What a chat last answered is kept, for the
// logo that its links wear.
//
// No React Native, so the regression suite reads the same rules.

const words = copy.panels.agentChat.linkPreview;

const STATE: Record<StudioChatGlanceState, string> = {
  working: words.working,
  needs_input: words.needsYou,
  queued: words.queued,
  idle: words.idle,
  done: words.done,
  failed: words.failed,
  stopped: words.stopped,
};

const ago = (at: number, now: number) => formatTimestamp(new Date(at).toISOString(), now);
const line = (parts: readonly (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** How a linked chat is doing, in a line. */
export function chatGlanceLine(read: ChatGlanceRead, now = Date.now()): string {
  if (!read.ok) return read.gone ? words.chatGone : words.chatAway;
  const { state, tasks, activityAt } = read.glance;
  return line([
    STATE[state],
    tasks && words.tasks(tasks.completed, tasks.total),
    activityAt !== undefined && words.active(ago(activityAt, now)),
  ]);
}

/** A linked artifact's version, when it was saved and whose chat it is, in a line. */
export function artifactGlanceLine(artifact: StudioArtifact | undefined, chat: string | null, now = Date.now()): string {
  const newest = artifact?.versions[0];
  if (!newest) return words.artifactGone;
  return line([copy.panels.agentChat.artifacts.version(newest.version), words.saved(ago(newest.at, now)), chat]);
}

/** A chat, or a sub-agent in it, on the machine that the phone reaches it by. */
export type GlancedChat = { deviceId: string; workspaceId: string; agentId: string | null };

const MAX_KNOWN = 100;
const known = new Map<string, StudioChatGlance>();
const listeners = new Set<() => void>();
const idOf = ({ deviceId, workspaceId, agentId }: GlancedChat) => JSON.stringify([deviceId, workspaceId, agentId]);

export function noteGlance(chat: GlancedChat, glance: StudioChatGlance): void {
  const id = idOf(chat);
  known.delete(id);
  known.set(id, glance);
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
  for (const listener of [...listeners]) listener();
}

/** What a chat last answered, or null for one that was not asked. */
export const knownGlance = (chat: GlancedChat): StudioChatGlance | null => known.get(idOf(chat)) ?? null;

export function onKnownGlances(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

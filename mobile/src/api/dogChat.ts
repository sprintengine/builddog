import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_DOG_CAPABILITY,
  studioGrantAllows,
  studioGrantAllowsTopic,
  type AgentLaunchSettings,
  type StudioWelcomeFrame,
} from "../../../packages/studio-protocol/src/public";
import { createDesktopConversationsApi, type ConversationThread } from "./desktopConversations";
import { desktopStudio, onDesktopStudioBack, studioFailure, studioTargetOf, type DesktopTarget } from "./desktopStudio";
import type { ApiResult } from "./types";
import { copy } from "../../../src/shared/copy";

// Dog, the orchestrator that each desktop runs (src/shared/dog.ts), as the
// phone reaches him. His chat lives on the desktop: the phone asks that
// desktop for it (`dog.chat`, which makes it the first time) and opens it in
// its ordinary chat screen. Each paired desktop has its own Dog.
//
// The desktop refuses his chat to any pairing that is not the owner's own
// device (`machine:operate`), because he runs with full permissions. The phone
// draws his button only where the desktop serves him, this pairing may open
// him, and he is turned on there (`DogSettings.enabled`, which the desktop's
// own Dog switch writes). The phone has no Dog switch of its own.

/** An id for one command, so that a desktop carries it out once. */
export function commandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Whether a desktop, by its welcome, serves Dog to this pairing and lets it
 * read whether he is turned on. A desktop that does not serve him is not
 * offered him, and a pairing that is not the owner's own device is refused his chat.
 */
export function dogOffered(welcome: Pick<StudioWelcomeFrame, "capabilities" | "grant"> | null): boolean {
  return (
    !!welcome &&
    welcome.capabilities.includes(STUDIO_DOG_CAPABILITY) &&
    welcome.capabilities.includes(STUDIO_AGENT_SETTINGS_CAPABILITY) &&
    studioGrantAllows(welcome.grant, "dog.chat") &&
    studioGrantAllows(welcome.grant, "launchSettings.get")
  );
}

/** Whether Dog is turned on, from the desktop's launch settings. Unset reads as off, as it does on the desktop. */
export function dogIsOn(settings: Pick<AgentLaunchSettings, "dog"> | null | undefined): boolean {
  return settings?.dog?.enabled === true;
}

/**
 * Hear whether Dog is turned on at a desktop that offers him to this pairing:
 * read now, again after each change to its launch settings, and again when its
 * connection comes back, since a change said while it was down is not
 * replayed. A desktop that cannot be read leaves him off. Stops on the
 * returned call.
 */
export function watchDogOn(target: DesktopTarget, onChange: (on: boolean) => void): () => void {
  const studio = studioTargetOf(target);
  let stopped = false;
  let stopTopic: (() => void) | null = null;
  const read = () => {
    void desktopStudio(studio)
      .then(async (client) => {
        if (stopped) return;
        if (!stopTopic && studioGrantAllowsTopic(client.welcome.grant, "launchSettings.changed")) {
          stopTopic = client.subscribe("launchSettings.changed", {}, {
            onPayload: (record) => {
              if (!stopped) onChange(dogIsOn(record.settings));
            },
          });
        }
        const snapshot = await client.rpc["launchSettings.get"]({});
        if (!stopped) onChange(dogIsOn(snapshot.settings));
      })
      .catch(() => {
        if (!stopped) onChange(false);
      });
  };
  read();
  const stopBack = onDesktopStudioBack(studio, read);
  return () => {
    stopped = true;
    stopBack();
    stopTopic?.();
  };
}

/**
 * Dog's chat on a desktop, made the first time: asked of the desktop, then
 * found in its list of chats, which is what the chat screen opens from.
 */
export async function openDogChat(target: DesktopTarget): Promise<ApiResult<ConversationThread>> {
  const studio = studioTargetOf(target);
  try {
    const client = await desktopStudio(studio);
    const chat = await client.rpc["dog.chat"]({ commandId: commandId() });
    const threads = await createDesktopConversationsApi(studio).list();
    const thread = threads.find((candidate) => candidate.workspaceId === chat.workspaceId && candidate.agentId === chat.agentId);
    if (!thread) return { ok: false, errorCode: "desktop_unavailable", message: copy.phone.api.dogChat.hisChatIsNotListedYet };
    return { ok: true, data: thread };
  } catch (error) {
    const failed = studioFailure(error);
    return { ok: false, errorCode: failed.errorCode, message: failed.message };
  }
}

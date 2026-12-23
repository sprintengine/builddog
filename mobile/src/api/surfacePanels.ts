import type { StudioClient } from "../../../packages/client-runtime/src/public";
import {
  STUDIO_SURFACE_PANELS_CAPABILITY,
  studioGrantAllows,
  studioGrantAllowsTopic,
} from "../../../packages/studio-protocol/src/public";
import {
  createSurfacePanelSession,
  type SurfacePanelClient,
  type SurfacePanelSession,
  type SurfacePanelWords,
} from "../../../packages/surface-reader/src/session";
import { surfacePanelsOf, type PhonePanel } from "../features/panels/panelLogic";
import { extensionQuoteToken } from "../../../src/shared/chat-quotes";
import { copy } from "../../../src/shared/copy";
import { desktopStudio, studioFailure, watchDesktopStudio, type DesktopStudioOptions, type DesktopTarget } from "./desktopStudio";
import type { ApiResult } from "./types";

// An extension's surface panels on a paired desktop, on the Studio protocol
// that every client speaks (desktopStudio.ts). The phone lists the panels of
// the desktop's extensions (`extension.contributions`) and draws one through
// the same session that a desktop window and a browser tab draw it through
// (packages/surface-reader/src/session.ts): the `surfaces.panel`
// subscription, and each press or edit sent with its number and the revision
// that the phone had.
//
// What the phone may do with a panel is its pairing's grant, read by the
// desktop: a pairing that may read the chats views a panel, and one that may
// drive them also acts on it. The phone draws the same controls either way,
// and the desktop refuses an action of a pairing that may only look, with a
// sentence that the panel shows. Nothing here is decided by the fact that
// this is a phone.

const LIST_TIMEOUT_MS = 15_000;

/** Whether this pairing may list and view the desktop's surface panels there. */
export function servesSurfacePanels(client: Pick<StudioClient, "supports" | "welcome">): boolean {
  return (
    client.supports(STUDIO_SURFACE_PANELS_CAPABILITY) &&
    studioGrantAllows(client.welcome.grant, "extension.contributions") &&
    studioGrantAllowsTopic(client.welcome.grant, "surfaces.panel")
  );
}

/**
 * The surface panels of the desktop's extensions, in the order its extensions
 * list them. A desktop that serves none, or a pairing that may not see them,
 * is answered with none.
 */
export async function listSurfacePanels(target: DesktopTarget, options: DesktopStudioOptions = {}): Promise<ApiResult<PhonePanel[]>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const data = await Promise.race([
      desktopStudio(target, options).then(async (client) =>
        servesSurfacePanels(client) ? surfacePanelsOf(await client.request("extension.contributions", {})) : [],
      ),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(copy.phone.api.tailnetControlClient.theDesktopDidNotAnswer)), LIST_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, data };
  } catch (error) {
    const failed = studioFailure(error);
    return { ok: false, errorCode: failed.errorCode, message: failed.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Hear whether the desktop is out of reach while one of its panels is open:
 * the sentence to show while its connection is being made again, and null
 * once it is back. The client resumes the panel's subscription by itself, so
 * the panel only stops taking presses in the meantime. A connection that
 * closes for good ends the subscription, and the panel says that itself.
 * `away` is the sentence: a panel's unless a door gives its own.
 */
export function watchPanelDesktop(
  target: DesktopTarget,
  listener: (away: string | null) => void,
  away: string = copy.phone.panels.away,
): () => void {
  return watchDesktopStudio(target, (state) => listener(state === "reconnecting" || state === "parked" ? away : null));
}

/**
 * A chat that a press named, by its workspace and its agent: at `item`, the id
 * of something in it, or with `quote` as a quote in its message box.
 */
export type PressedChat = { workspaceId: string; agentId: string; item?: string; quote?: string };

export type OpenSurfacePanel = {
  client: SurfacePanelClient;
  extensionId: string;
  panelId: string;
  /** The chat's workspace on the desktop, which the panel keeps its data for, as a window's pane does; null for a door. */
  workspaceId: string | null;
  /** The agent whose chat the panel was opened from. */
  agentId?: string;
  /** The sentences that the session says itself; a panel's when absent. */
  words?: SurfacePanelWords;
  /** A fresh id for each action, which names it in the desktop's audit. */
  commandId(): string;
  /** Called only from a press that stood still. */
  openUrl(url: string): void;
  /**
   * Opens a chat of this desktop in the phone's own chat screen. Absent where
   * the phone cannot open the surface's chats, as for a door of one of the
   * desktop's machines, and a press that names a chat then says so.
   */
  openChat?(chat: PressedChat): void;
  locale?: string;
  warn?: (message: string) => void;
};

/** One surface panel, held while the phone shows it. */
export function openSurfacePanel(options: OpenSurfacePanel): SurfacePanelSession {
  const words = options.words ?? copy.phone.panels;
  return createSurfacePanelSession({
    client: options.client,
    panel: { extensionId: options.extensionId, panelId: options.panelId, workspaceId: options.workspaceId, ...(options.agentId ? { agentId: options.agentId } : {}) },
    words: {
      actionTooLarge: words.actionTooLarge,
      tooLarge: words.tooLarge,
      ended: words.ended,
      unreadable: words.unreadable,
      chatNotHere: words.chatNotHere,
      chatItemNotHere: words.chatItemNotHere,
      quoteTooLong: words.quoteTooLong,
      fileNotHere: words.fileNotHere,
    },
    commandId: options.commandId,
    openUrl: options.openUrl,
    // The chat is the one in the workspace that the press named, or else in the panel's. A door is in no
    // workspace, so a press in a door names it, and one that does not opens nothing and says so. The phone
    // opens a chat through its link screen, which says so itself when the chat cannot be found, as the chat's
    // screen does when it does not hold the item.
    openChat: (chat) => {
      const workspaceId = chat.workspaceId ?? options.workspaceId;
      if (workspaceId === null || !options.openChat) return false;
      options.openChat({ workspaceId, agentId: chat.id, ...(chat.item === undefined ? {} : { item: chat.item }) });
      return true;
    },
    // The same chat, with the text as a quote in its message box. The chat's screen puts it there.
    quoteInChat: (quote) => {
      if (extensionQuoteToken(quote.text, 1) === null) return "too-long";
      const workspaceId = quote.workspaceId ?? options.workspaceId;
      if (workspaceId === null || !options.openChat) return false;
      options.openChat({ workspaceId, agentId: quote.id, quote: quote.text });
      return true;
    },
    // The phone has no editor to bring a file forward in, so the surface says that files open on the desktop.
    openFile: () => false,
    ...(options.locale ? { locale: options.locale } : {}),
    ...(options.warn ? { warn: options.warn } : {}),
  });
}

import { useEffect, useRef } from "react";

import { latestEditorShowId, type TranscriptEntry } from "../../../../packages/conversation-timeline/src/public";
import type { StudioEditorShown } from "../../../../packages/studio-protocol/src/public";
import type { ConversationApi } from "../../api/desktopConversations";
import type { FileViewFile } from "./shownSteps";

// What a chat's editor shows (`editor.open` and `editor.open_diff`), on the
// phone. The desktop that runs the chat keeps it; the phone reads it when the
// chat opens and after each call that changed it finishes. The phone has no
// editor to open it behind, so it opens it only when it sent the chat's
// latest message (`front`), and each opening once: the files in the file view
// that a chat draws, the diff in the changes screens, both read from the desktop.

/** The opening each chat last opened, by desktop and chat. */
const opened = new Map<string, string>();

export function useChatEditorShown(
  api: Pick<ConversationApi, "editorShown"> | null | undefined,
  chat: { deviceId: string | undefined; workspaceId: string; agentId: string },
  entries: readonly TranscriptEntry[],
  open: ((shown: StudioEditorShown) => void) | undefined,
): void {
  const latest = latestEditorShowId(entries);
  const openRef = useRef(open);
  openRef.current = open;
  const { deviceId, workspaceId, agentId } = chat;
  useEffect(() => {
    if (!api || !openRef.current) return;
    let current = true;
    void api
      .editorShown({ workspaceId, agentId })
      .then((shown) => {
        if (!current || !shown?.front) return;
        const memo = JSON.stringify([deviceId ?? null, workspaceId, agentId]);
        if (opened.get(memo) === shown.id) return;
        opened.set(memo, shown.id);
        openRef.current?.(shown);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, latest, deviceId, workspaceId, agentId]);
}

/** The files a chat's editor shows, as the file view in a chat draws them: the lines named are marked. */
export function editorShownFiles(shown: StudioEditorShown): FileViewFile[] {
  return shown.files.map((file) => ({
    path: file.path,
    name: file.name,
    highlights: file.range ? [{ from: file.range.startLine, to: file.range.endLine ?? file.range.startLine }] : [],
  }));
}

/** The path, relative to its repository, of the file that a chat editor's diff lands on; null for none. */
export function editorDiffFocus(shown: StudioEditorShown): string | null {
  const diff = shown.diff;
  if (!diff?.focusPath) return null;
  const root = diff.repoRoot.replace(/[\\/]+$/u, "");
  const inside = diff.focusPath.startsWith(`${root}/`) || diff.focusPath.startsWith(`${root}\\`);
  return inside ? diff.focusPath.slice(root.length + 1).replace(/\\/gu, "/") : null;
}

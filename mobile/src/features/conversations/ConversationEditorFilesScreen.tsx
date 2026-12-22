import { useMemo, useState } from "react";

import { Screen } from "../../components/Screen";
import { LoadedPicture } from "./ConversationImage";
import { isConversationImagePath } from "./conversationImageLogic";
import { FileViewCard } from "./ShownStepCards";
import type { FileViewFile } from "./shownSteps";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { toolDetailChat } from "./toolOutput";
import { copy } from "../../../../src/shared/copy";

// How many times a linked file was opened, which tells each opening from the last.
let openings = 0;

/**
 * The files that the chat's editor shows (`editor.open`), read from the
 * desktop when they are drawn, in the file view that a chat draws them in.
 * With `linked`, the file that a reply linked to, read by its path; a picture
 * is drawn as one.
 */
export function ConversationEditorFilesScreen({
  conversation,
  files,
  linked = false,
  onBack,
}: {
  conversation: LiveConversationKey;
  files: FileViewFile[];
  linked?: boolean;
  onBack: () => void;
}) {
  const live = useLiveConversation(conversation);
  const api = live?.api;
  const { workspaceId, agentId } = conversation;
  const reader = useMemo(
    () => ({
      read: (path: string) =>
        api
          ? linked
            ? api.linkedFile(path)
            : api.fileView({ workspaceId, agentId, path })
          : Promise.resolve({ ok: false as const, problem: "unavailable" as const, message: "" }),
    }),
    [api, workspaceId, agentId, linked],
  );
  // A file is kept by chat and path. A linked file is read each time it is
  // opened, since the agent may have changed it since.
  const [opened] = useState(() => (linked ? `\0${++openings}` : ""));
  const chat = toolDetailChat(conversation.deviceId, workspaceId, agentId) + opened;
  const picture = linked && api && isConversationImagePath(files[0].path) ? files[0] : null;
  return (
    <Screen title={files[0]?.name ?? copy.phone.conversations.conversationEditorFilesScreen.files} onBack={onBack}>
      {picture ? (
        <LoadedPicture
          id={`file\n${chat}\n${picture.path}`}
          load={() => api!.linkedPicture(picture.path)}
          picture={{ label: picture.name }}
        />
      ) : (
        <FileViewCard
          files={files}
          reader={reader}
          chat={chat}
          desktopName={null}
        />
      )}
    </Screen>
  );
}

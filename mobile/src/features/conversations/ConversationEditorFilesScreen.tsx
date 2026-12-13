import { useMemo } from "react";

import { Screen } from "../../components/Screen";
import { FileViewCard } from "./ShownStepCards";
import type { FileViewFile } from "./shownSteps";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { toolDetailChat } from "./toolOutput";
import { copy } from "../../../../src/shared/copy";

/**
 * The files that the chat's editor shows (`editor.open`), read from the
 * desktop when they are drawn, in the file view that a chat draws them in.
 */
export function ConversationEditorFilesScreen({
  conversation,
  files,
  onBack,
}: {
  conversation: LiveConversationKey;
  files: FileViewFile[];
  onBack: () => void;
}) {
  const live = useLiveConversation(conversation);
  const api = live?.api;
  const { workspaceId, agentId } = conversation;
  const reader = useMemo(
    () => ({
      read: (path: string) =>
        api
          ? api.fileView({ workspaceId, agentId, path })
          : Promise.resolve({ ok: false as const, problem: "unavailable" as const, message: "" }),
    }),
    [api, workspaceId, agentId],
  );
  return (
    <Screen title={files[0]?.name ?? copy.phone.conversations.conversationEditorFilesScreen.files} onBack={onBack}>
      <FileViewCard
        files={files}
        reader={reader}
        chat={toolDetailChat(conversation.deviceId, workspaceId, agentId)}
        desktopName={null}
      />
    </Screen>
  );
}

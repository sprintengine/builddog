import { useEffect } from "react";
import { ScrollView } from "react-native";

import { projectThreadState } from "../../../../src/shared/conversation/projectThreads";
import { copy } from "../../../../src/shared/copy";
import { iconSize, RemoteMachineGlyph } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { StateBlock } from "../../components/StateBlock";
import { projectOfChat } from "../projects/phoneProjects";
import { useChats } from "./ChatsContext";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { chatSubagentName } from "./subagentLogic";
import { openedSubagent, type OpenedSubagent } from "./threadPlaces";
import { usePhonePlaces } from "./usePhonePlaces";

/**
 * A project's thread on a machine that this phone doesn't reach: where it can
 * be opened, and what its project last heard of it. One that waits its turn
 * has no chat on its machine yet, and says that. It reads the project's own
 * chat, which stays open beneath, so the thread takes this screen's place the
 * moment that the phone can open it.
 */
export function ThreadElsewhereScreen({
  project,
  threadId,
  onBack,
  onOpen,
}: {
  /** The project's chat, which lists the thread. */
  project: LiveConversationKey;
  threadId: string;
  onBack: () => void;
  /** The thread's own chat, in this screen's place. */
  onOpen: (target: OpenedSubagent) => void;
}) {
  const contentStyle = useListContentStyle();
  const live = useLiveConversation(project);
  const places = usePhonePlaces();
  const thread = live?.subagents.find((each) => each.agentId === threadId);
  const { projects } = useChats();
  const target =
    live && thread
      ? openedSubagent(
          thread,
          {
            deviceId: project.deviceId,
            thread: live.effectiveThread,
            name: projectOfChat(projects, project)?.name ?? live.effectiveThread.title,
            main: !live.parent,
          },
          places,
        )
      : null;
  const opened = target && !("away" in target) ? target : null;
  const reached = opened !== null;
  useEffect(() => {
    if (opened) onOpen(opened);
    // Once, the moment that the machine is reached.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reached]);

  const words = copy.projects.thread;
  const machine = thread?.elsewhere?.machine;
  const state = thread ? projectThreadState(thread) : null;
  return (
    <ScreenFrame onBack={onBack} title={thread ? chatSubagentName(thread) : copy.projects.threads.threads}>
      <ScrollView contentContainerStyle={contentStyle}>
        {opened ? null : machine && state ? (
          <StateBlock
            icon={<RemoteMachineGlyph size={iconSize.md} tone="textMuted" />}
            {...(thread?.elsewhere?.chatId
              ? { title: words.onAMachineOutOfReach(machine), body: `${words.openItThere(machine)}\n\n${words.lastHeard(state)}` }
              : { title: copy.projects.threads.onMachine(machine, state) })}
          />
        ) : (
          <StateBlock title={copy.phone.conversations.conversationLinkScreen.thisConversationIsNoLonger} />
        )}
      </ScrollView>
    </ScreenFrame>
  );
}

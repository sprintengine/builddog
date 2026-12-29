import { StyleSheet, View } from "react-native";

import type { ConversationSubagent, ConversationListedThread as ConversationThread } from "../../../../packages/conversation-protocol/src/public";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ConversationApi } from "../../api/desktopConversations";
import type { MobileSession } from "../../api/types";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { cliForChatProvider } from "./launchLogic";
import { PendingCard } from "./RequestCard";
import { goneRequests, LOST_REQUEST_SENTENCE } from "./sendRules";
import { chatSubagentName, subagentThread } from "./subagentLogic";
import { toolDetailChat } from "./toolOutput";
import { usePhoneConversation } from "./usePhoneConversation";

// What a chat's subagents wait on the person for, at the end of the chat that
// started them, as on the desktop (`agentChat/subagentRequests.tsx`). A
// subagent is a chat of its own, so its question is read from its own chat and
// answered there; a person who works in the chat above would otherwise not
// meet it until going in. The card goes with the question, however it ended:
// the answer then stands in the transcript.

type Around = {
  session: MobileSession | undefined;
  /** The chat that started them, whose machine they run on. */
  chat: ConversationThread;
  api?: ConversationApi;
  offers?: PhoneChatOffers | null;
  onOpen?: (subagent: ConversationSubagent) => void;
  /** A finger went down in an answer's field. */
  onFieldTouch?: () => void;
};

export function ThreadQuestions({ subagents, ...around }: Around & { subagents: readonly ConversationSubagent[] }) {
  return subagents
    .filter((subagent) => subagent.status === "needs_input")
    .map((subagent) => <ThreadQuestion key={subagent.agentId} subagent={subagent} {...around} />);
}

function ThreadQuestion({ subagent, session, chat, api, offers, onOpen, onFieldTouch }: Around & { subagent: ConversationSubagent }) {
  const styles = useThemedStyles(createStyles);
  const thread = subagentThread(subagent, chat);
  const own = usePhoneConversation(session, thread, api, offers);
  if (own.pending.length === 0) return null;
  const gone = goneRequests(own.pending, own.actionErrors);
  const canAct = own.offers.operate && own.state === "live";
  const cli = cliForChatProvider(subagent.providerId);
  return (
    <View style={styles.cards}>
      {own.pending.map((item) => (
        <PendingCard
          key={item.id}
          pending={item}
          asker={{ name: chatSubagentName(subagent), cli, ...(onOpen ? { onOpen: () => onOpen(subagent) } : {}) }}
          command={(input) => {
            try {
              own.command(input);
              return true;
            } catch {
              return false;
            }
          }}
          enabled={canAct && !gone.has(item.id) && !own.pendingActionIds.has(item.id)}
          agentName={chatSubagentName(subagent)}
          error={gone.has(item.id) ? LOST_REQUEST_SENTENCE : own.actionErrors[item.id]}
          gone={gone.has(item.id)}
          plans={own.offers.plans}
          chat={toolDetailChat(session?.deviceId ?? "", thread.workspaceId, thread.agentId)}
          onLinkBlocked={() => own.setNotice(copy.phone.conversations.conversationScreen.thisLinkCannotBeOpened)}
          onFieldTouch={onFieldTouch}
        />
      ))}
    </View>
  );
}

const createStyles = () => StyleSheet.create({ cards: { gap: space.lg } });

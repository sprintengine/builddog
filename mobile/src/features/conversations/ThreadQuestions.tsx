import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { ConversationSubagent, ConversationListedThread as ConversationThread } from "../../../../packages/conversation-protocol/src/public";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ConversationApi, ConversationConnectionState } from "../../api/desktopConversations";
import type { MobileSession } from "../../api/types";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { cliForChatProvider } from "./launchLogic";
import { AskerLine, PendingCard, type RequestAsker } from "./RequestCard";
import { goneRequests, LOST_REQUEST_SENTENCE } from "./sendRules";
import { chatSubagentName, subagentThread } from "./subagentLogic";
import { sessionElsewhere } from "./threadPlaces";
import { toolDetailChat } from "./toolOutput";
import { usePhoneConversation } from "./usePhoneConversation";
import { useHeldWhileInFront, usePhonePlaces } from "./usePhonePlaces";

// What a chat's subagents wait on the person for, at the end of the chat that
// started them, as on the desktop (`agentChat/subagentRequests.tsx`). A
// subagent is a chat of its own, so its question is read from its own chat and
// answered there; a person who works in the chat above would otherwise not
// meet it until going in. The card goes with the question, however it ended:
// the answer then stands in the transcript. A project's thread on another
// machine is read and answered on that machine; where the phone doesn't reach
// it, the question stands with where to answer it.

type Around = {
  session: MobileSession | undefined;
  /** The chat that started them, on whose machine they run unless their row names another. */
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
    .map((subagent) =>
      subagent.elsewhere ? (
        <QuestionElsewhere key={subagent.agentId} subagent={subagent} machine={subagent.elsewhere.machine} {...around} />
      ) : (
        <ThreadQuestion key={subagent.agentId} subagent={subagent} {...around} />
      ),
    );
}

function QuestionElsewhere({ machine, ...around }: Around & { subagent: ConversationSubagent; machine: string }) {
  const session = sessionElsewhere(around.subagent, usePhonePlaces());
  useHeldWhileInFront(session);
  const out = <AskedOutOfReach subagent={around.subagent} machine={machine} onOpen={around.onOpen} />;
  return session ? <ThreadQuestion {...around} session={session} machine={machine} outOfReach={out} /> : out;
}

/** What a thread asks on a machine that this phone can't reach: its words, and where to answer. */
function AskedOutOfReach({ subagent, machine, onOpen }: Pick<Around, "onOpen"> & { subagent: ConversationSubagent; machine: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.away}>
      <AskerLine asker={askerOf(subagent, machine, onOpen)} lead={copy.panels.agentChat.subagentRequests.questionFrom} />
      <Text style={styles.asks}>{subagent.waitingFor ?? copy.projects.threads.needsYou}</Text>
      <Text style={styles.where}>{copy.projects.thread.answerItThere(machine)}</Text>
    </View>
  );
}

const askerOf = (subagent: ConversationSubagent, machine: string | undefined, onOpen: Around["onOpen"]): RequestAsker => ({
  name: chatSubagentName(subagent),
  cli: cliForChatProvider(subagent.providerId),
  ...(machine ? { machine } : {}),
  ...(onOpen ? { onOpen: () => onOpen(subagent) } : {}),
});

function ThreadQuestion({
  subagent,
  session,
  chat,
  api,
  offers,
  onOpen,
  onFieldTouch,
  machine,
  outOfReach = null,
}: Around & {
  subagent: ConversationSubagent;
  /** Its machine, when that is not the chat's. */
  machine?: string;
  /** What stands in while that machine does not answer, since no answer could be sent. A half-written one is kept. */
  outOfReach?: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const thread = subagentThread(subagent, chat);
  const own = usePhoneConversation(session, thread, api, offers);
  if (outOfReach && OUT_OF_REACH.has(own.state)) return outOfReach;
  if (own.pending.length === 0) return null;
  const gone = goneRequests(own.pending, own.actionErrors);
  const canAct = own.offers.operate && own.state === "live";
  return (
    <View style={styles.cards}>
      {own.pending.map((item) => (
        <PendingCard
          key={item.id}
          pending={item}
          asker={askerOf(subagent, machine, onOpen)}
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

/** The states of a connection in which a chat's machine does not answer. */
const OUT_OF_REACH: ReadonlySet<string> = new Set<ConversationConnectionState>(["offline", "unavailable", "blocked"]);

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    cards: { gap: space.lg },
    // Under another question's card it needs the room that a card has around it.
    away: { gap: space.xs, paddingTop: space.md },
    asks: { ...typography.body, color: colors.toneWarn },
    where: { ...typography.meta, color: colors.textMuted },
  });

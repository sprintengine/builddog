import { useCallback } from "react";
import { StyleSheet, Text } from "react-native";

import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import { Screen } from "../../components/Screen";
import { useToast } from "../../components/Toast";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { typography, type Theme } from "../../theme/tokens";
import { ChatAroundProvider } from "./chatAround";
import { planBody, planTitle } from "./conversationLogic";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { copy } from "../../../../src/shared/copy";

const STATUS: Record<"approved" | "denied" | "cancelled", string> = {
  approved: copy.phone.conversations.conversationPlanScreen.youApprovedThisPlan,
  denied: copy.phone.conversations.conversationPlanScreen.youDeniedThisPlan,
  cancelled: copy.phone.conversations.conversationPlanScreen.theTurnEndedBeforeThis,
};

/**
 * A plan the agent proposed, as a page: a plan is a document, with headings,
 * phases and file lists, and it reads as one rather than squeezed into the
 * dock. The decision stays in the chat's dock.
 */
export function ConversationPlanScreen({
  conversation,
  requestId,
  onBack,
}: {
  conversation: LiveConversationKey;
  requestId: string;
  onBack: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const live = useLiveConversation(conversation);
  const plan = live?.plans[requestId];
  // Held, so the plan is not parsed again for every delta the chat streams.
  // Said here, over the plan: the chat's own notice is on the screen under it.
  const { show } = useToast();
  const onLinkBlocked = useCallback(
    () => show(copy.phone.conversations.conversationPlanScreen.thisLinkCannotBeOpened, "warn"),
    [show],
  );
  return (
    <Screen title={(plan && planTitle(plan.plan)) || copy.phone.conversations.conversationPlanScreen.plan} subtitle={live ? <Text numberOfLines={1} style={styles.meta}>{live.effectiveThread.title}</Text> : undefined} onBack={onBack}>
      {!plan ? (
        <Text style={styles.meta}>
          {live ? copy.phone.conversations.conversationPlanScreen.thisPlanIsInAn : copy.phone.conversations.conversationPlanScreen.openTheChatToRead}
        </Text>
      ) : (
        <>
          {plan.status !== "pending" ? <Text style={styles.meta}>{STATUS[plan.status]}</Text> : null}
          <ChatAroundProvider chat={conversation}>
            <MarkdownDocument
              body={planBody(plan.plan) || plan.plan}
              onLinkBlocked={onLinkBlocked}
              files={live?.files}
              message={requestId}
            />
          </ChatAroundProvider>
        </>
      )}
    </Screen>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    meta: { ...typography.meta, color: colors.textMuted },
  });

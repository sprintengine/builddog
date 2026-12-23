import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { ConversationTransfer } from "../../../../packages/conversation-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "./ChatsContext";
import { transferProgressWords, useRunningTransfer, type TransferChat } from "./chatTransfer";

const words = copy.panels.agentChat.chatTransfer;

/**
 * What stands in the composer's place while a chat goes to another machine and
 * once it is there: how far the move is, or where the chat continues. A chat
 * goes on in one place, so there is no box to write in here.
 */
export function ChatTransferBar({
  chat,
  transfer,
  onOpen,
}: {
  chat: TransferChat;
  transfer: ConversationTransfer | null;
  /** Opens a chat by its address, as a link to it does. */
  onOpen?: (address: { environmentId: string; chatId: string }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const running = useRunningTransfer(chat);
  const { resumeTransfer, keepTransferredChat, transferPlaceName } = useChats();
  const [busy, setBusy] = useState(false);
  if (!running && !transfer) return null;
  const moved = !running && transfer?.state === "moved" ? transfer.to : null;
  const there = moved?.workspaceId;
  const machine = running?.machine ?? transferPlaceName(transfer!.to) ?? transfer!.to.name;
  const during = (work: Promise<unknown>) => {
    setBusy(true);
    void work.finally(() => setBusy(false));
  };
  return (
    <View style={styles.bar}>
      <Text accessibilityLiveRegion="polite" style={styles.words}>
        {running
          ? transferProgressWords(machine, running.progress)
          : moved
            ? words.continuesOn(machine)
            : words.cutShort(machine)}
      </Text>
      {running ? (
        // Past this point the other machine is making the chat, and it is too late to call it off.
        running.progress.stage === "arriving" ? null : (
          <PrimaryButton label={words.cancel} onPress={running.cancel} variant="secondary" />
        )
      ) : moved ? (
        there && onOpen && transferPlaceName(moved) !== null ? (
          <PrimaryButton
            label={words.open}
            onPress={() => onOpen({ environmentId: moved.environmentId, chatId: there })}
          />
        ) : null
      ) : (
        <>
          <PrimaryButton disabled={busy} label={words.tryAgain} onPress={() => during(resumeTransfer(chat, transfer!))} />
          <PrimaryButton
            disabled={busy}
            label={words.keepItHere}
            onPress={() => during(keepTransferredChat(chat, transfer!))}
            variant="secondary"
          />
        </>
      )}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bar: {
      gap: space.sm,
      padding: space.lg,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderDefault,
    },
    words: { ...typography.meta, color: colors.textDefault },
  });

import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { iconSize, RemoteMachineGlyph, SearchIcon } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { CantReach, StateBlock } from "../../components/StateBlock";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "./ChatsContext";
import { chatListNeedsUpdate, chatListStaleWords, chatOpenedKey, chatRowTitle, resolveChatLink, type ChatListRow } from "./conversationListLogic";
import type { ChatLink } from "./conversationLogic";
import type { HomeStackParamList } from "../../navigation/types";
import { deviceIdOfEnvironment } from "./chatArtifacts";
import { useLinkedSubagent } from "./linkedChats";
import { usePhonePlaces } from "./usePhonePlaces";
import { projectOfThreadElsewhere } from "../../../../src/shared/conversation/projectThreads";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.conversations.chatLinkScreen;

/**
 * A chat link opened on the phone (`builddog://chat/<environmentId>/<id>`,
 * which "Copy link to chat" writes on a desktop). The phone reads every paired
 * desktop's chats afresh and looks for it on the desktop that is that
 * environment (`resolveChatLink`); a link that names no environment is
 * looked for on every desktop. On one desktop it opens at once, in place of
 * this screen; on several the person picks; on none it says so. A link to a
 * sub-agent opens the sub-agent, with its chat one step up, and one to a
 * project's thread on another machine opens the thread, with its project one
 * step up. Where the phone doesn't reach that machine it opens the project,
 * which says so. Like the desktop, it only ever navigates.
 */
export function ChatLinkScreen({
  link,
  under,
  onBack,
  onOpen,
  onPair,
}: {
  link: ChatLink;
  /** For a link to a sub-agent, the agents that it runs under, as the link's `under` has them. */
  under?: string;
  onBack: () => void;
  /** Opens the chat in this screen's place. */
  onOpen: (target: HomeStackParamList["Conversation"]) => void;
  /** To pairing, for a phone that no desktop shares its chats with. */
  onPair: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const { chats, failures, markChatOpened, projects, refresh, stale, streamingDesktops } = useChats();
  const places = usePhonePlaces();
  // The list as it is now, not as it was last read: a chat linked from the
  // desktop is often one opened there a moment ago. Read through a ref: the
  // read is rebuilt whenever a pairing is re-read, and that is not a reason
  // to look again.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const [read, setRead] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setRead(false);
    void refreshRef
      .current()
      .catch(() => undefined)
      .finally(() => {
        if (live) setRead(true);
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  const target = useMemo(() => {
    if (!read) return null;
    const found = resolveChatLink(link, chats);
    if (found.kind !== "none") return found;
    const project = projectOfThreadElsewhere(projects, link)?.project;
    const row = project && chats.find((each) => each.deviceId === project.deviceId && each.thread.agentId === project.agentId);
    return row ? { kind: "one" as const, row } : found;
  }, [read, link, chats, projects]);
  const subagent = useLinkedSubagent();
  const open = (row: ChatListRow) => {
    markChatOpened(chatOpenedKey(row.deviceId, row.thread.agentId));
    const chat = { deviceId: row.deviceId, thread: row.thread, ...(row.threadOf ? { parent: row.threadOf } : {}) };
    if (!under || !link.agentId) return onOpen(chat);
    // A sub-agent is in no list of chats: it is found from the chat it works for, which opens where it is gone.
    void subagent(row.deviceId, { workspaceId: link.chatId, agentId: link.agentId, under: under.split(",") }).then((found) => {
      if (!found) return onOpen(chat);
      const { environmentId, thread, parent } = found;
      if (!environmentId) return onOpen({ deviceId: row.deviceId, ...found });
      const there = deviceIdOfEnvironment(environmentId, places);
      const at = { deviceId: row.deviceId, workspaceId: row.thread.workspaceId };
      onOpen(there && parent ? { deviceId: there, thread, parent: { ...parent, at } } : chat);
    });
  };
  const opened = useRef(false);
  useEffect(() => {
    if (target?.kind !== "one" || opened.current) return;
    opened.current = true;
    open(target.row);
    // Once, the moment the one desktop is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const again = () => setAttempt((value) => value + 1);
  // The chat may be on a desktop that this phone can't read until one of the two is updated.
  const toUpdate = stale.filter((entry) => chatListNeedsUpdate(entry.kind)).map((entry) => chatListStaleWords({ ...entry, since: null }, Date.now()));

  return (
    <ScreenFrame onBack={onBack} title={copy.phone.conversations.chatLinkScreen.openChat}>
      <ScrollView contentContainerStyle={contentStyle}>
        {!target || target.kind === "one" ? (
          <SkeletonRows count={2} label={copy.phone.conversations.chatLinkScreen.lookingForTheChatOn} />
        ) : target.kind === "several" ? (
          <View style={styles.group}>
            <Text style={styles.lead}>{copy.phone.conversations.chatLinkScreen.thisChatIsOnSeveral}</Text>
            <Card variant="list">
              {target.rows.map((row, index) => (
                <CardRow
                  accessibilityLabel={copy.phone.conversations.chatLinkScreen.on(chatRowTitle(row).title, row.desktopName)}
                  chevron
                  first={index === 0}
                  key={row.deviceId}
                  leading={<RemoteMachineGlyph size={iconSize.sm} />}
                  meta={chatRowTitle(row).title}
                  onPress={() => open(row)}
                  title={row.desktopName}
                />
              ))}
            </Card>
          </View>
        ) : streamingDesktops > 0 && failures.length > 0 ? (
          // It may well be on one of these, so that is said before "not found".
          <>
            <CantReach names={failures} onRetry={again} second={{ label: words.backToChats, onPress: onBack }} />
            {toUpdate.map((line) => (
              <Text key={line} style={styles.lead}>
                {line}
              </Text>
            ))}
          </>
        ) : (
          <StateBlock
            action={streamingDesktops === 0 ? { label: words.pairADesktop, onPress: onPair } : { label: words.tryAgain, onPress: again }}
            body={streamingDesktops === 0 ? words.noPairedDesktopSharesIts : toUpdate.join(" ") || words.itMayHaveBeenSettled}
            icon={<SearchIcon size={iconSize.md} tone="textMuted" />}
            second={{ label: words.backToChats, onPress: onBack }}
            title={words.thatChatIsntOnA}
          />
        )}
      </ScrollView>
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    group: {
      gap: space.sm,
    },
    lead: {
      ...typography.meta,
      color: colors.textMuted,
      paddingHorizontal: space["2xs"],
    },
  });

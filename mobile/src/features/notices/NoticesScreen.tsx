import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, StatusDot } from "../../components/Card";
import { Chip } from "../../components/Chip";
import { BellIcon, FolderGlyph, RemoteMachineGlyph, iconSize } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { SkeletonRows } from "../../components/Skeleton";
import { CantReach, StateBlock } from "../../components/StateBlock";
import { useNow } from "../../components/useNow";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, touchSlop, typography, type Theme, fontWeight } from "../../theme/tokens";
import {
  chatListNeedsUpdate,
  chatListStaleWords,
  formatChatSettledAt,
  type ChatListRow,
  type ChatListStale,
} from "../conversations/conversationListLogic";
import { buildNotices, splitNotices, type Notice, type NoticeBuildInput, type NoticeLane } from "./noticesLogic";
import { copy } from "../../../../src/shared/copy";

/**
 * The bell.
 *
 * The machines its notices come from under the title, and a two-segment toggle between
 * what needs you and what can wait. Everything on it is derived from the chat
 * list the phone already holds, so there is no notification store: a chat that
 * no longer waits is simply no longer listed.
 */
export function NoticesScreen({
  chats,
  residents,
  projects,
  openedAt,
  machines,
  readIds,
  onMarkAllRead,
  onBack,
  onOpenChat,
  loaded,
  unanswered,
  stale,
  onRefresh,
}: {
  chats: readonly ChatListRow[];
  residents: NoticeBuildInput["residents"];
  projects: NoticeBuildInput["projects"];
  openedAt: Record<string, number>;
  /** Every paired machine's name by its id. */
  machines: ReadonlyMap<string, string>;
  readIds: string[];
  onMarkAllRead: (ids: string[]) => void;
  onBack: () => void;
  onOpenChat: (target: Notice["target"]) => void;
  /** Whether the desktops' chats have been read at all: before that, an empty list is not news. */
  loaded: boolean;
  /** The desktops that did not answer the last read, whose chats are not in here. */
  unanswered: readonly string[];
  /** The desktops that refused this phone, whose chats are in here as they were last listed. */
  stale: readonly ChatListStale[];
  onRefresh: () => Promise<void>;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const now = useNow(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void onRefresh()
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  };
  const refreshControl = useRefreshControl(refresh, refreshing);
  const [lane, setLane] = useState<NoticeLane>("needs-you");

  const notices = useMemo(() => buildNotices({ chats, residents, projects, openedAt, now, machines }), [chats, residents, projects, now, openedAt, machines]);
  const lanes = splitNotices(notices, readIds);
  const rows = lane === "needs-you" ? lanes.needsYou : lanes.canWait;
  const noneAnswered = loaded && notices.length === 0 && machines.size > 0 && unanswered.length >= machines.size;
  const unreadIds = new Set(lanes.unreadCanWait.map((notice) => notice.id));

  return (
    <ScreenFrame
      backLabel={copy.phone.notices.noticesScreen.backToChats}
      onBack={onBack}
      subtitle={
        <Text numberOfLines={1} style={styles.sub}>
          {machines.size > 1
            ? copy.phone.notices.noticesScreen.fromMachines(machines.size)
            : ([...machines.values()][0] ?? copy.phone.notices.noticesScreen.noDesktopPaired)}
        </Text>
      }
      title={copy.phone.notices.noticesScreen.notices}
    >
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        <SegmentedToggle
          onChange={setLane}
          options={[
            { value: "needs-you", label: copy.phone.notices.noticesScreen.needsYou(lanes.needsYou.length) },
            { value: "can-wait", label: copy.phone.notices.noticesScreen.canWait(lanes.canWait.length) },
          ]}
          value={lane}
        />

        {lane === "can-wait" && lanes.unreadCanWait.length > 0 ? (
          <View style={styles.sectionRow}>
            <Pressable
              accessibilityLabel={copy.phone.notices.noticesScreen.markAllRead}
              accessibilityRole="button"
              hitSlop={touchSlop(typography.meta.lineHeight)}
              onPress={() => onMarkAllRead(lanes.canWait.map((notice) => notice.id))}
            >
              <Text style={styles.markRead}>{copy.phone.notices.noticesScreen.markAllRead}</Text>
            </Pressable>
          </View>
        ) : null}

        {!loaded && rows.length === 0 ? (
          <SkeletonRows label={copy.phone.notices.noticesScreen.reading} />
        ) : noneAnswered ? (
          <CantReach names={unanswered} onRetry={refresh} retrying={refreshing} />
        ) : rows.length === 0 ? (
          <StateBlock
            body={lane === "needs-you" ? copy.phone.notices.noticesScreen.needsYouBody : copy.phone.notices.noticesScreen.canWaitBody}
            icon={<BellIcon size={iconSize.md} tone="textMuted" />}
            title={
              lane === "needs-you"
                ? copy.phone.notices.noticesScreen.nothingIsWaitingOnYou
                : copy.phone.notices.noticesScreen.nothingNewSinceYouLast
            }
          />
        ) : (
          <Card variant="list">
            {rows.map((notice, index) => (
              <NoticeRow
                first={index === 0}
                key={notice.id}
                notice={notice}
                now={now}
                onOpen={() => onOpenChat(notice.target)}
                unread={unreadIds.has(notice.id)}
              />
            ))}
          </Card>
        )}
        {stale
          .filter((entry) => chatListNeedsUpdate(entry.kind))
          .map((entry) => (
            <Text key={entry.deviceId} style={styles.footnote}>
              {chatListStaleWords(entry, now)}
            </Text>
          ))}
        {loaded && !noneAnswered && unanswered.length > 0 ? (
          <Text style={styles.footnote}>{copy.phone.notices.noticesScreen.notHeardFrom(unanswered)}</Text>
        ) : null}
        {loaded && !noneAnswered && machines.size > 0 ? (
          <Text style={styles.footnote}>{copy.phone.notices.noticesScreen.onlyWhileOpen}</Text>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}

function NoticeRow({
  notice,
  now,
  first,
  unread,
  onOpen,
}: {
  notice: Notice;
  now: number;
  first: boolean;
  unread: boolean;
  onOpen: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const waiting = notice.lane === "needs-you";

  return (
    <Pressable
      accessibilityHint={waiting ? copy.phone.notices.noticesScreen.opensTheChatThatIs : copy.phone.notices.noticesScreen.opensIt}
      accessibilityLabel={[notice.title, notice.message, notice.context, notice.machine].filter(Boolean).join(", ")}
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        first ? null : styles.rowDivider,
        pressed ? styles.rowPressed : null,
        // A can-wait row that has been read stays in the list, quieter. It is
        // not removed: "mark all read" is not "delete", and a person who read
        // something an hour ago may still want to find it.
        !waiting && !unread ? styles.rowRead : null,
      ]}
    >
      <View style={styles.rowDot}>
        <StatusDot tone={waiting ? "warn" : "good"} />
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={2} style={[styles.rowTitle, waiting ? styles.rowTitleWarn : null]}>
          {notice.title}
        </Text>
        {notice.message ? (
          <Text numberOfLines={2} style={styles.rowLine}>
            {notice.message}
          </Text>
        ) : null}
        {notice.context || notice.machine ? (
          <View style={styles.rowChips}>
            {notice.context ? <Chip icon={<FolderGlyph size={iconSize.xs} />} label={notice.context} /> : null}
            {notice.machine ? <Chip icon={<RemoteMachineGlyph size={iconSize.xs} />} label={notice.machine} /> : null}
          </View>
        ) : null}
      </View>
      <Text style={styles.rowAge}>{formatChatSettledAt(notice.at, now)}</Text>
    </Pressable>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    sub: { ...typography.meta, color: colors.textMuted },
    sectionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      paddingHorizontal: space["2xs"],
      paddingTop: space.sm,
    },
    markRead: {
      ...typography.meta,
      color: colors.accentPrimary,
      fontWeight: fontWeight.medium,
    },
    footnote: {
      ...typography.meta,
      color: colors.textSubtle,
      textAlign: "center",
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.lg,
      paddingHorizontal: space.xl,
      paddingVertical: space.lg,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
    },
    rowPressed: {
      backgroundColor: colors.bgHover,
    },
    rowRead: {
      opacity: 0.65,
    },
    rowDot: {
      paddingTop: space.xs,
    },
    rowText: {
      flex: 1,
      minWidth: 0,
      gap: space["3xs"],
    },
    rowTitle: {
      ...typography.body,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
    },
    rowTitleWarn: {
      color: colors.toneWarn,
    },
    rowLine: {
      ...typography.meta,
      color: colors.textMuted,
    },
    rowChips: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      paddingTop: space["2xs"],
    },
    rowAge: {
      ...typography.micro,
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
      paddingTop: space["2xs"],
    },
  });

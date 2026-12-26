import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, StatusDot } from "../../components/Card";
import { Chip } from "../../components/Chip";
import { FolderGlyph, RemoteMachineGlyph, iconSize } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { useNow } from "../../components/useNow";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, touchSlop, typography, type Theme, fontWeight } from "../../theme/tokens";
import { formatChatSettledAt, type ChatListRow } from "../conversations/conversationListLogic";
import { buildNotices, splitNotices, type Notice, type NoticeBuildInput, type NoticeLane } from "./noticesLogic";
import { copy } from "../../../../src/shared/copy";

/**
 * The bell.
 *
 * A big title, the desktop as its subtitle, and a two-segment toggle between
 * what needs you and what can wait. Everything on it is derived from the chat
 * list the phone already holds, so there is no notification store: a chat that
 * no longer waits is simply no longer listed.
 */
export function NoticesScreen({
  chats,
  residents,
  openedAt,
  machines,
  readIds,
  onMarkAllRead,
  onBack,
  onOpenChat,
}: {
  chats: readonly ChatListRow[];
  residents: NoticeBuildInput["residents"];
  openedAt: Record<string, number>;
  /** Every paired machine's name by its id. */
  machines: ReadonlyMap<string, string>;
  readIds: string[];
  onMarkAllRead: (ids: string[]) => void;
  onBack: () => void;
  onOpenChat: (target: Notice["target"]) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const now = useNow(false);
  const [lane, setLane] = useState<NoticeLane>("needs-you");

  const notices = useMemo(() => buildNotices({ chats, residents, openedAt, now, machines }), [chats, residents, now, openedAt, machines]);
  const lanes = splitNotices(notices, readIds);
  const rows = lane === "needs-you" ? lanes.needsYou : lanes.canWait;
  const unreadIds = new Set(lanes.unreadCanWait.map((notice) => notice.id));

  return (
    <ScreenFrame backLabel={copy.phone.notices.noticesScreen.backToChats} flush onBack={onBack}>
      <ScrollView contentContainerStyle={contentStyle}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.h1}>{copy.phone.notices.noticesScreen.notices}</Text>
          <Text style={styles.sub}>{machines.size > 1
              ? copy.phone.notices.noticesScreen.fromMachines(machines.size)
              : ([...machines.values()][0] ?? copy.phone.notices.noticesScreen.noDesktopPaired)}</Text>
        </View>

        <SegmentedToggle
          onChange={setLane}
          options={[
            { value: "needs-you", label: copy.phone.notices.noticesScreen.needsYou(lanes.needsYou.length) },
            { value: "can-wait", label: copy.phone.notices.noticesScreen.canWait(lanes.canWait.length) },
          ]}
          value={lane}
        />

        <View style={styles.sectionRow}>
          <Text accessibilityRole="header" style={styles.section}>{copy.phone.notices.noticesScreen.open}</Text>
          {lane === "can-wait" && lanes.unreadCanWait.length > 0 ? (
            <Pressable
              accessibilityLabel={copy.phone.notices.noticesScreen.markAllRead}
              accessibilityRole="button"
              hitSlop={touchSlop(typography.meta.lineHeight)}
              onPress={() => onMarkAllRead(lanes.canWait.map((notice) => notice.id))}
            >
              <Text style={styles.markRead}>{copy.phone.notices.noticesScreen.markAllRead}</Text>
            </Pressable>
          ) : null}
        </View>

        {rows.length === 0 ? (
          <Card>
            <Text style={styles.empty}>
              {lane === "needs-you"
                ? copy.phone.notices.noticesScreen.nothingIsWaitingOnYou
                : copy.phone.notices.noticesScreen.nothingNewSinceYouLast}
            </Text>
          </Card>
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
    head: {
      gap: space["3xs"],
      paddingBottom: space.sm,
    },
    h1: {
      fontSize: 30,
      lineHeight: 34,
      fontWeight: fontWeight.emphasis,
      letterSpacing: -0.5,
      color: colors.textPrimary,
    },
    sub: {
      ...typography.body,
      fontSize: 16,
      color: colors.textMuted,
    },
    sectionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: space["2xs"],
      paddingTop: space.sm,
    },
    section: {
      fontSize: 20,
      lineHeight: 26,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
    },
    markRead: {
      ...typography.meta,
      color: colors.accentPrimary,
      fontWeight: fontWeight.medium,
    },
    empty: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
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

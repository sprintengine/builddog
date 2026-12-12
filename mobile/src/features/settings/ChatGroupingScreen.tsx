import { ScrollView, StyleSheet, View } from "react-native";

import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SettingsChoice } from "../../components/SettingsRow";
import { space } from "../../theme/tokens";
import {
  CHAT_GROUPING_LABEL,
  CHAT_GROUPINGS,
  CHAT_LINE_PART_LABEL,
  CHAT_ROW_STYLE_LABEL,
  CHAT_ROW_STYLES,
  type ChatGrouping,
  type ChatRowStyle,
} from "../conversations/chatGrouping";
import { CHAT_LINE_PARTS, type ChatLinePart, type ChatLineParts } from "../../../../src/shared/chat-line-parts";
import { copy } from "../../../../src/shared/copy";

const groupingAccessibilityLabel: Record<ChatGrouping, string> = {
  recent: copy.phone.settings.chatGroupingScreen.listChatsNewestFirst,
  project: copy.phone.settings.chatGroupingScreen.groupChatsByProject,
  date: copy.phone.settings.chatGroupingScreen.groupChatsByDate,
  connection: copy.phone.settings.chatGroupingScreen.groupChatsByConnection,
};

const rowStyleAccessibilityLabel: Record<ChatRowStyle, string> = {
  full: copy.phone.settings.chatGroupingScreen.showChatsInFull,
  line: copy.phone.settings.chatGroupingScreen.showChatsOnOneLine,
};

const linePartAccessibilityLabel: Record<ChatLinePart, string> = {
  icon: copy.phone.settings.chatGroupingScreen.showProjectIcon,
  name: copy.phone.settings.chatGroupingScreen.showProjectName,
  connection: copy.phone.settings.chatGroupingScreen.showConnection,
};

/**
 * How Home lists its chats, as rows with a check, as Appearance has: how the
 * chats are grouped, then whether each row is one line or verbose, then, only
 * while it is one line, what that line shows before the title, where each
 * choice is on or off by itself. Space alone
 * separates the three runs, since each choice names itself. The desktop
 * sidebar offers the same views; the choice is this phone's own.
 */
export function ChatGroupingScreen({
  grouping,
  onChange,
  rowStyle,
  onRowStyleChange,
  lineParts,
  onLinePartsChange,
  onBack,
}: {
  grouping: ChatGrouping;
  onChange: (grouping: ChatGrouping) => void;
  rowStyle: ChatRowStyle;
  onRowStyleChange: (style: ChatRowStyle) => void;
  lineParts: ChatLineParts;
  onLinePartsChange: (parts: ChatLineParts) => void;
  onBack: () => void;
}) {
  const contentStyle = useListContentStyle(space["3xs"]);
  return (
    <ScreenFrame backLabel={copy.phone.settings.chatGroupingScreen.backToSettings} onBack={onBack} title={copy.phone.settings.chatGroupingScreen.chatList}>
      <ScrollView contentContainerStyle={contentStyle}>
        {CHAT_GROUPINGS.map((option) => (
          <SettingsChoice
            accessibilityLabel={groupingAccessibilityLabel[option]}
            key={option}
            label={CHAT_GROUPING_LABEL[option]}
            onPress={() => onChange(option)}
            selected={option === grouping}
          />
        ))}
        <View style={styles.gap} />
        {CHAT_ROW_STYLES.map((option) => (
          <SettingsChoice
            accessibilityLabel={rowStyleAccessibilityLabel[option]}
            key={option}
            label={CHAT_ROW_STYLE_LABEL[option]}
            onPress={() => onRowStyleChange(option)}
            selected={option === rowStyle}
          />
        ))}
        {rowStyle === "line" ? (
          <>
            <View style={styles.gap} />
            {CHAT_LINE_PARTS.map((part) => (
              <SettingsChoice
                accessibilityLabel={linePartAccessibilityLabel[part]}
                key={part}
                label={CHAT_LINE_PART_LABEL[part]}
                onPress={() => onLinePartsChange({ ...lineParts, [part]: !lineParts[part] })}
                selected={lineParts[part]}
              />
            ))}
          </>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}

const styles = StyleSheet.create({
  gap: {
    height: space.xl,
  },
});

import { ScrollView, StyleSheet, View } from "react-native";

import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SettingsChoice } from "../../components/SettingsRow";
import { space } from "../../theme/tokens";
import {
  CHAT_GROUPING_LABEL,
  CHAT_GROUPINGS,
  CHAT_LINE_DETAIL_LABEL,
  CHAT_LINE_DETAILS,
  CHAT_ROW_STYLE_LABEL,
  CHAT_ROW_STYLES,
  type ChatGrouping,
  type ChatLineDetail,
  type ChatRowStyle,
} from "../conversations/chatGrouping";
import { copy } from "../../../../src/shared/copy";

const groupingAccessibilityLabel: Record<ChatGrouping, string> = {
  recent: copy.phone.settings.chatGroupingScreen.listChatsNewestFirst,
  project: copy.phone.settings.chatGroupingScreen.groupChatsByProject,
  date: copy.phone.settings.chatGroupingScreen.groupChatsByDate,
  connection: copy.phone.settings.chatGroupingScreen.groupChatsByConnection,
};

const rowStyleAccessibilityLabel: Record<ChatRowStyle, string> = {
  full: copy.phone.settings.chatGroupingScreen.showChatsOnTwoLines,
  line: copy.phone.settings.chatGroupingScreen.showChatsOnOneLine,
};

const lineDetailAccessibilityLabel: Record<ChatLineDetail, string> = {
  title: copy.phone.settings.chatGroupingScreen.showTitleOnly,
  project: copy.phone.settings.chatGroupingScreen.showTitleAndProject,
  connection: copy.phone.settings.chatGroupingScreen.showTitleAndConnection,
  both: copy.phone.settings.chatGroupingScreen.showTitleProjectAndConnection,
};

/**
 * How Home lists its chats, as rows with a check, as Appearance has: how the
 * chats are grouped, then whether each row takes two lines or one, then, only
 * while it takes one, what that line shows before the title. Space alone
 * separates the three runs, since each choice names itself. The desktop
 * sidebar offers the same views; the choice is this phone's own.
 */
export function ChatGroupingScreen({
  grouping,
  onChange,
  rowStyle,
  onRowStyleChange,
  lineDetail,
  onLineDetailChange,
  onBack,
}: {
  grouping: ChatGrouping;
  onChange: (grouping: ChatGrouping) => void;
  rowStyle: ChatRowStyle;
  onRowStyleChange: (style: ChatRowStyle) => void;
  lineDetail: ChatLineDetail;
  onLineDetailChange: (detail: ChatLineDetail) => void;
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
            {CHAT_LINE_DETAILS.map((option) => (
              <SettingsChoice
                accessibilityLabel={lineDetailAccessibilityLabel[option]}
                key={option}
                label={CHAT_LINE_DETAIL_LABEL[option]}
                onPress={() => onLineDetailChange(option)}
                selected={option === lineDetail}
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

import { ScrollView } from "react-native";

import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SettingsCard, SettingsGroupLabel, SettingsChoice } from "../../components/SettingsRow";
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
 * while it takes one, what that line shows before the title. Each run is a
 * card of its own with no heading, since each choice names itself. The desktop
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
  const contentStyle = useListContentStyle(space.lg);
  return (
    <ScreenFrame backLabel={copy.phone.settings.chatGroupingScreen.backToSettings} onBack={onBack} title={copy.phone.settings.chatGroupingScreen.chatList}>
      <ScrollView contentContainerStyle={contentStyle}>
        <SettingsGroupLabel>{copy.phone.settings.chatGroupingScreen.order}</SettingsGroupLabel>
        <SettingsCard>
          {CHAT_GROUPINGS.map((option) => (
            <SettingsChoice
              accessibilityLabel={groupingAccessibilityLabel[option]}
              key={option}
              label={CHAT_GROUPING_LABEL[option]}
              onPress={() => onChange(option)}
              selected={option === grouping}
            />
          ))}
        </SettingsCard>
        <SettingsGroupLabel>{copy.phone.settings.chatGroupingScreen.rowSize}</SettingsGroupLabel>
        <SettingsCard>
          {CHAT_ROW_STYLES.map((option) => (
            <SettingsChoice
              accessibilityLabel={rowStyleAccessibilityLabel[option]}
              key={option}
              label={CHAT_ROW_STYLE_LABEL[option]}
              onPress={() => onRowStyleChange(option)}
              selected={option === rowStyle}
            />
          ))}
        </SettingsCard>
        {rowStyle === "line" ? (
          <>
          <SettingsGroupLabel>{copy.phone.settings.chatGroupingScreen.besideTheTitle}</SettingsGroupLabel>
          <SettingsCard>
            {CHAT_LINE_DETAILS.map((option) => (
              <SettingsChoice
                accessibilityLabel={lineDetailAccessibilityLabel[option]}
                key={option}
                label={CHAT_LINE_DETAIL_LABEL[option]}
                onPress={() => onLineDetailChange(option)}
                selected={option === lineDetail}
              />
            ))}
          </SettingsCard>
          </>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}

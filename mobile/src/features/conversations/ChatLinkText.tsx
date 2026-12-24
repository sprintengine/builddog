import { useContext, type ReactNode } from "react";
import { Linking, StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";
import { Path } from "react-native-svg";

import { GlyphFrame, iconSize } from "../../components/glyphs/Glyph";
import { useTheme } from "../../theme/ThemeProvider";
import { copy } from "../../../../src/shared/copy";
import { ChatsContext } from "./ChatsContext";
import { chatRowTitle, resolveChatLink } from "./conversationListLogic";
import type { ChatLink } from "./conversationLogic";

/**
 * A link to a chat, in a message, as the desktop draws it (its `ChatLinkText`):
 * the chat mark, then its words, or the chat's title now for a link that has
 * none. A press opens the chat.
 */
export function ChatLinkText({
  link,
  href,
  label,
  style,
}: {
  link: ChatLink;
  href: string;
  /** Empty for a link that stands bare. */
  label: ReactNode;
  style: StyleProp<TextStyle>;
}) {
  const { colors } = useTheme();
  const chats = useContext(ChatsContext)?.chats;
  const title = () => {
    const found = resolveChatLink(link, chats ?? []);
    if (found.kind !== "one") return copy.phone.conversations.conversationListLogic.chat;
    return found.row.workspaceTitle?.trim() || chatRowTitle(found.row).title;
  };
  return (
    <Text accessibilityRole="link" onPress={() => void Linking.openURL(href).catch(() => undefined)}>
      <GlyphFrame viewBox="0 0 24 24" color={StyleSheet.flatten(style)?.color ?? colors.textPrimary} size={iconSize.xs}>
        <Path
          d="M5 5.75h14a1.75 1.75 0 0 1 1.75 1.75v7a1.75 1.75 0 0 1-1.75 1.75H10l-3.75 3v-3H5A1.75 1.75 0 0 1 3.25 15.5v-8A1.75 1.75 0 0 1 5 5.75Z"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinejoin="round"
          fill="none"
        />
      </GlyphFrame>
      {"\u00a0"}
      <Text style={style}>{label || title()}</Text>
    </Text>
  );
}

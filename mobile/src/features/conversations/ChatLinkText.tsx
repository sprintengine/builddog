import type { ReactNode } from "react";
import { Linking, StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";
import { Path } from "react-native-svg";

import { CliLogo } from "../../components/glyphs";
import { GlyphFrame, iconSize } from "../../components/glyphs/Glyph";
import { useTheme } from "../../theme/ThemeProvider";
import { copy } from "../../../../src/shared/copy";
import { chatGlanceLine } from "./chatGlance";
import type { ChatLink } from "./conversationLogic";
import { showLinkPreview, useLinkedChat } from "./linkedChats";

/** What a chat is marked with where it is named: its harness's logo, or a chat's mark while that is not known. */
export function ChatMark({ cli, color, size }: { cli: string | null; color: string; size: number }) {
  if (cli) return <CliLogo cli={cli} color={color} size={size} />;
  return (
    <GlyphFrame viewBox="0 0 24 24" color={color} size={size}>
      <Path
        d="M5 5.75h14a1.75 1.75 0 0 1 1.75 1.75v7a1.75 1.75 0 0 1-1.75 1.75H10l-3.75 3v-3H5A1.75 1.75 0 0 1 3.25 15.5v-8A1.75 1.75 0 0 1 5 5.75Z"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinejoin="round"
        fill="none"
      />
    </GlyphFrame>
  );
}

/**
 * A link to a chat or a sub-agent, in a message, as the desktop draws it (its
 * `ChatLinkText`): its harness's logo, then its words, or its title now for a
 * link that has none. A press opens it. Held, it says how the chat is doing.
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
  const chat = useLinkedChat(link);
  const open = () => void Linking.openURL(href).catch(() => undefined);
  const title = chat.title ?? copy.phone.conversations.conversationListLogic.chat;
  const preview = async () => {
    const read = await chat.ask().catch(() => ({ ok: false, gone: false }) as const);
    showLinkPreview(read.ok ? read.glance.title : title, chatGlanceLine(read), open);
  };
  return (
    <Text accessibilityRole="link" onLongPress={() => void preview()} onPress={open}>
      <ChatMark cli={chat.cli} color={String(StyleSheet.flatten(style)?.color ?? colors.textPrimary)} size={iconSize.xs} />
      {"\u00a0"}
      <Text style={style}>{label || title}</Text>
    </Text>
  );
}

import { NavigationContext } from "@react-navigation/native";
import { useContext, useRef, type ReactNode } from "react";
import { Linking, StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";
import { Path } from "react-native-svg";

import { CliLogo } from "../../components/glyphs";
import { GlyphFrame, iconSize } from "../../components/glyphs/Glyph";
import { useTheme } from "../../theme/ThemeProvider";
import { copy } from "../../../../src/shared/copy";
import { ChatAroundContext, subagentAround } from "./chatAround";
import { chatGlanceLine } from "./chatGlance";
import type { ChatLink } from "./conversationLogic";
import { showLinkPreview, useLinkedChat, useLinkedSubagent } from "./linkedChats";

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
 * link that has none. A press opens it, a sub-agent of the chat that the link
 * stands in over that chat. Held, it says how the chat is doing.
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
  // Null where a reply is drawn outside the app's screens.
  const navigation = useContext(NavigationContext) as { push?: (name: string, params: object) => void } | undefined;
  const around = useContext(ChatAroundContext);
  const findSubagent = useLinkedSubagent();
  const opening = useRef(false);
  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    const own = navigation?.push ? await subagentAround(link, around, findSubagent) : null;
    opening.current = false;
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    if (own) navigation?.push?.("Conversation", own);
    else await Linking.openURL(href).catch(() => undefined);
  };
  const title = chat.title ?? copy.phone.conversations.conversationListLogic.chat;
  const preview = async () => {
    const read = await chat.ask().catch(() => ({ ok: false, gone: false }) as const);
    showLinkPreview(read.ok ? read.glance.title : title, chatGlanceLine(read), () => void open());
  };
  return (
    <Text accessibilityRole="link" onLongPress={() => void preview()} onPress={() => void open()}>
      <ChatMark cli={chat.cli} color={String(StyleSheet.flatten(style)?.color ?? colors.textPrimary)} size={iconSize.xs} />
      {"\u00a0"}
      <Text style={style}>{label || title}</Text>
    </Text>
  );
}

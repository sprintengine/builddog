import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

import type { ConversationApi } from "../../api/desktopConversations";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ReplyFiles } from "../../components/document/replyFiles";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { LoadedPicture } from "./ConversationImage";
import { ReplyMedia } from "./ReplyMedia";
import { replyLinkedFile, replyMediaSource, replyPictureSource, type ReplyPictureSource } from "./replyFileLogic";
import type { FileViewFile } from "./shownSteps";

/**
 * The files and pictures that a chat's replies name. A file and a picture on
 * the chat's machine are read from there, where it serves them to this pairing
 * (`linkedFiles`); `folder` is the chat's folder, which a relative path is in.
 * `chat` tells the chat from every other, on this machine and the rest.
 */
export function useReplyFiles(
  offers: Pick<PhoneChatOffers, "linkedFiles">,
  api: ConversationApi | null | undefined,
  chat: string,
  folder: string | null,
  onOpenFile: ((file: FileViewFile) => void) | undefined,
): ReplyFiles {
  const served = offers.linkedFiles && api ? api : null;
  // Held apart, so that a new handler does not have every reply parsed again.
  const openRef = useRef(onOpenFile);
  openRef.current = onOpenFile;
  return useMemo(
    () => ({
      open(href) {
        const file = served && openRef.current ? replyLinkedFile(href, folder) : null;
        if (file) openRef.current?.(file);
        return file !== null;
      },
      picture(src, alt, message) {
        const media = served ? replyMediaSource(src, folder) : null;
        if (media && served) return <ReplyMedia key={media.path} media={media} alt={alt} api={served} />;
        const source = replyPictureSource(src, folder);
        if (!source || (source.kind === "path" && !served)) return null;
        return <ReplyPicture source={source} alt={alt} api={served} reply={`${chat}\n${message}`} />;
      },
    }),
    [served, chat, folder],
  );
}

// The web pictures that the person asked for. A reply that is still arriving
// mounts its last blocks again as it grows, and what was shown stays shown.
const askedFor = new Set<string>();

function ReplyPicture({
  source,
  alt,
  api,
  reply,
}: {
  source: ReplyPictureSource;
  alt: string;
  api: ConversationApi | null;
  /** The chat and the message that name it. */
  reply: string;
}) {
  const styles = useThemedStyles(createStyles);
  const [, setAsked] = useState(0);
  if (source.kind === "web" && !askedFor.has(source.url))
    return (
      <Pressable
        accessibilityRole="button"
        hitSlop={space.sm}
        onPress={() => {
          askedFor.add(source.url);
          setAsked((count) => count + 1);
        }}
        style={({ pressed }) => (pressed ? styles.pressed : null)}
      >
        <Text style={styles.load}>{copy.panels.agentChat.conversationImage.imageLoadFrom(alt, source.host)}</Text>
      </Pressable>
    );
  const label = alt || (source.kind === "path" ? source.path.split(/[\\/]/u).at(-1)! : copy.phone.conversations.conversationImageLogic.image);
  return source.kind === "path" ? (
    <LoadedPicture
      // The same path is another file on another machine, and may be a new one in
      // a later message. A row that scrolls back finds what it already read.
      id={`file\n${reply}\n${source.path}`}
      load={() => (api ? api.linkedPicture(source.path) : Promise.resolve({ ok: false, problem: "unavailable" }))}
      picture={{ label }}
    />
  ) : (
    <LoadedPicture id={source.url} load={() => Promise.resolve({ ok: true, uri: source.url })} picture={{ label }} />
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    load: { ...typography.meta, color: colors.textMuted, textDecorationLine: "underline", marginVertical: space["2xs"] },
    pressed: { opacity: 0.7 },
  });

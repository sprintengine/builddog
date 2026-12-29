import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";

import type { WorkspacesApi } from "../../api/tailnetWorkspaces";
import { CardRow } from "../../components/Card";
import { CliLogo, iconSize, PullRequestStateGlyph } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, type Theme } from "../../theme/tokens";
import {
  draftWithReference,
  matchReferences,
  modelReferenceRows,
  referenceTrigger,
  type ReferenceRow,
} from "../../../../src/shared/chat-reference";
import { copy } from "../../../../src/shared/copy";
import { useChats } from "./ChatsContext";
import type { ConversationThread } from "../../api/desktopConversations";
import { ChatMark } from "./ChatLinkText";
import { chatReferences, pullRequestReferences } from "./referenceLogic";

const NONE: ReferenceRow[] = [];
const PER_KIND = 5;
const PULL_REQUESTS = 30;

/** What the box offers for the `@` or `#` at its caret, and the draft that picking a row makes. */
export function useComposerReferences({
  words,
  caret,
  open,
  own,
  workspacesApi,
  delegates,
}: {
  /** The draft's words, with each reference as its link. */
  words: string;
  caret: number;
  open: { deviceId: string; workspaceId: string; agentId: string };
  own: ConversationThread["pullRequests"];
  workspacesApi: WorkspacesApi | null;
  /** The chat's agent may start sub-agents, so `@` offers the models to start one on. */
  delegates: boolean;
}): { rows: ReferenceRow[]; pick: (row: ReferenceRow) => string } | null {
  const { chats } = useChats();
  const { deviceId, workspaceId, agentId } = open;
  const trigger = useMemo(() => referenceTrigger(words, caret), [words, caret]);
  const kind = trigger?.kind ?? null;
  const [models, setModels] = useState(NONE);
  const wantsModels = kind === "mention" && delegates;
  useEffect(() => {
    if (!wantsModels || !workspacesApi) return;
    let live = true;
    void workspacesApi
      .listCliRuntimes()
      .then((result) => {
        if (live && result.ok) setModels(modelReferenceRows(result.data ?? []));
      })
      .catch(() => {
        /* The chats are still listed. */
      });
    return () => {
      live = false;
    };
  }, [wantsModels, workspacesApi]);
  const listed = useMemo(() => {
    const chat = { deviceId, workspaceId, agentId };
    if (kind === "mention") return chatReferences(chats, chat);
    return kind === "pull-request" ? pullRequestReferences(chats, chat, own) : NONE;
  }, [kind, chats, deviceId, workspaceId, agentId, own]);
  if (!trigger) return null;
  const { query } = trigger;
  const rows =
    kind === "pull-request"
      ? matchReferences(listed, query, PULL_REQUESTS)
      : // A model is offered once something is typed, as on the desktop.
        [...matchReferences(listed, query, PER_KIND), ...(query && delegates ? matchReferences(models, query, PER_KIND) : [])];
  return rows.length ? { rows, pick: (row) => draftWithReference(words, trigger, row.markdown) } : null;
}

/** The rows, over the box. */
export function ComposerReferenceList({ rows, onPick }: { rows: readonly ReferenceRow[]; onPick: (row: ReferenceRow) => void }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  return (
    <ScrollView
      accessibilityLabel={copy.phone.conversations.composerReferences.suggestions}
      keyboardShouldPersistTaps="always"
      style={styles.list}
    >
      {rows.map((row, index) => (
        <CardRow
          key={row.key}
          first={index === 0}
          leading={
            row.mark.kind === "model" ? (
              <CliLogo cli={row.mark.cli} size={iconSize.sm} />
            ) : row.mark.kind === "pull-request" ? (
              <PullRequestStateGlyph color={colors.textMuted} size={iconSize.sm} state={row.mark.state} />
            ) : (
              <ChatMark cli={row.mark.cli ?? null} color={colors.textMuted} size={iconSize.sm} />
            )
          }
          onPress={() => onPick(row)}
          title={row.label}
          trailing={row.detail}
        />
      ))}
    </ScrollView>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    // Five rows or so, so the last of the reply stays in view over the keyboard.
    list: {
      maxHeight: 240,
      borderRadius: radius.composer,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.composerSurface,
      boxShadow: depth.float,
    },
  });
};

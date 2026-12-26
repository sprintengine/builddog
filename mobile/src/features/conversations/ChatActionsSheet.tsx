import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { SearchField } from "../../components/SearchField";

import { iconSize } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import {
  actionsPageRows,
  messagePressAction,
  messageRowText,
  messageTimeLabel,
  phoneMenuActions,
  type ChatActionId,
  type ChatActionMessage,
  type ChatCommand,
} from "./chatActionsLogic";
import { ActionsGlyph, CompactGlyph, ForkChatGlyph, HandOffGlyph, RewindChatGlyph } from "./toolGlyphs";

// The phone's "This chat" in the composer's "+", as the desktop's "+"
// menu has it (app-shell redesign, owner 2026-12-03): Compact and Hand off
// are one tap; Fork from… and Rewind to… lead to the person's
// messages; "All actions for this chat…" leads to every action the chat
// has here, with what each does, and under them every command its agent runs,
// each of which goes into the box. The desktop's Actions card floats above the
// box; on the phone it is a page of the same pop-out (`ComposerOptionsPopout`).

const words = copy.panels.agentChat.chatActions;
// Shorter where the phone's pop-out is narrower than the desktop's card.
const phoneWords = copy.phone.conversations.chatActions;

/** What the "+"'s This chat group reads and does. */
export type PhoneThisChat = {
  offered: readonly ChatActionId[];
  messages: readonly ChatActionMessage[];
  /** A turn is running: a fork or a rewind waits for it to end. */
  running: boolean;
  /** How full the context window is, for Compact's line; null where the chat has not said. */
  contextPercent: number | null;
  onCompact: () => void;
  onHandoff: () => void;
  onFork: (message: ChatActionMessage) => void;
  onRewind: (message: ChatActionMessage) => void;
  /** The commands the chat's agent runs, as the desktop's card lists them. */
  commands: readonly ChatCommand[];
  /** The agent's list is being read on the desktop and none is known yet. */
  commandsLoading: boolean;
  /** The Actions page is opening: the list is read again. */
  onOpenActions: () => void;
  /** Puts a command in the box, opening the message. */
  onCommand: (command: ChatCommand) => void;
};

/** The sheet's pages past its first, for This chat. */
export type ChatActionsPage = "actions" | "fork" | "rewind";

export function chatActionsPageTitle(page: ChatActionsPage): string {
  return page === "actions" ? words.actions : page === "fork" ? words.forkFromTitle : words.rewindToTitle;
}

function ActionGlyph({ id, color }: { id: ChatActionId; color: string }) {
  switch (id) {
    case "compact":
      return <CompactGlyph color={color} size={iconSize.sm} />;
    case "handoff":
      return <HandOffGlyph color={color} size={iconSize.sm} />;
    case "fork":
      return <ForkChatGlyph color={color} size={iconSize.sm} />;
    case "rewind":
      return <RewindChatGlyph color={color} size={iconSize.sm} />;
    default:
      return <ActionsGlyph color={color} size={iconSize.sm} />;
  }
}

/** Run an action, or page to where it is chosen; `done` closes the sheet first. */
function act(id: ChatActionId, model: PhoneThisChat, onPage: (page: ChatActionsPage) => void, done: () => void) {
  if (id === "fork" || id === "rewind") {
    onPage(id);
    return;
  }
  done();
  if (id === "compact") model.onCompact();
  else if (id === "handoff") model.onHandoff();
}

/** The group on the sheet's first page. */
export function ThisChatGroup({
  model,
  onPage,
  onDone,
}: {
  model: PhoneThisChat;
  onPage: (page: ChatActionsPage) => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const waits = model.running ? words.afterThisTurn : undefined;
  return (
    <View accessibilityLabel={words.thisChat}>
      {phoneMenuActions(model.offered).map((id) => (
        <SheetOption
          opens={id === "fork" || id === "rewind"}
          disabled={(id === "fork" || id === "rewind") && model.running}
          icon={<ActionGlyph color={colors.textMuted} id={id} />}
          key={id}
          label={words.name[id]}
          onPress={() => act(id, model, onPage, onDone)}
          sub={
            id === "compact" && model.contextPercent !== null
              ? words.contextUsed(model.contextPercent)
              : id === "fork" || id === "rewind"
                ? waits
                : undefined
          }
        />
      ))}
      <SheetOption
        icon={<ActionsGlyph color={colors.textMuted} size={iconSize.sm} />}
        label={phoneWords.allActions}
        readAs={words.allActions}
        onPress={() => {
          model.onOpenActions();
          onPage("actions");
        }}
        opens
      />
    </View>
  );
}

/** A page of the sheet past its first: every action, or the messages to fork from or rewind to. */
export function ChatActionsPageView({
  page,
  model,
  onPage,
  onDone,
}: {
  page: ChatActionsPage;
  model: PhoneThisChat;
  onPage: (page: ChatActionsPage) => void;
  onDone: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  if (page === "actions") {
    const rows = actionsPageRows(model.offered, model.commands, query, words.name);
    return (
      <View>
        {/* A few actions need no search; an agent's commands run to dozens. */}
        {model.commands.length > 0 ? (
          <SearchField onChangeText={setQuery} placeholder={phoneWords.search} value={query} />
        ) : null}
        {rows.actions.map((id) => {
          const waits = (id === "fork" || id === "rewind") && model.running;
          return (
            <SheetOption
              disabled={waits}
              icon={<ActionGlyph color={colors.textMuted} id={id} />}
              key={id}
              label={words.name[id]}
              onPress={() => act(id, model, onPage, onDone)}
              // The name says enough to pick it; what it does is read aloud, not printed under it.
              readAs={`${words.name[id]}. ${words.description[id]}`}
              sub={waits ? words.afterThisTurn : undefined}
            />
          );
        })}
        {model.commandsLoading && model.commands.length === 0 ? (
          <Text style={styles.lead}>{words.readingCommands}</Text>
        ) : null}
        {rows.commands.length > 0 && rows.actions.length > 0 ? <View style={styles.gap} /> : null}
        {rows.commands.map((command) => (
          <SheetOption
            // A command has no mark of its own; its name lines up with the actions'.
            icon={<View style={styles.noMark} />}
            key={command.name}
            label={`/${command.name}`}
            onPress={() => {
              onDone();
              model.onCommand(command);
            }}
            sub={command.description}
          />
        ))}
        {query.trim() && rows.actions.length === 0 && rows.commands.length === 0 ? (
          <Text style={styles.lead}>{words.noMatch(query.trim())}</Text>
        ) : null}
      </View>
    );
  }
  if (model.messages.length === 0)
    return <Text style={styles.lead}>{words.noMessagesYet}</Text>;
  // Read as the page opens: a page open across midnight keeps its words.
  const now = Date.now();
  return (
    <View>
      {model.messages.map((message) => {
        // The row is the message's words and its time, nothing more (owner,
        // round 11). A message with pictures or files is listed as it is, and
        // a tap says why the phone leaves it to the desktop: the phone would
        // give it back without them.
        const time = messageTimeLabel(message.createdAt, now);
        const text = messageRowText(message.text);
        return (
          <SheetOption
            aside={time || undefined}
            disabled={model.running}
            key={message.id}
            label={text}
            labelLines={2}
            onPress={() => {
              const action = messagePressAction(message, page);
              if (action === "explain") {
                Alert.alert(phoneWords.withPicturesTitle, phoneWords.withPicturesBody);
                return;
              }
              onDone();
              if (action === "fork") model.onFork(message);
              else model.onRewind(message);
            }}
            readAs={time ? `${time}, ${text}` : text}
          />
        );
      })}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    // The agent's commands sit apart from the app's actions by space.
    gap: {
      height: space.sm,
    },
    noMark: { width: iconSize.sm },
    lead: {
      ...typography.meta,
      color: colors.textMuted,
      paddingHorizontal: space.xs,
      paddingBottom: space.sm,
    },
  });

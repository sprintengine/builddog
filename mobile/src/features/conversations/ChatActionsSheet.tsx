import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { SearchField } from "../../components/SearchField";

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
import { ActionsGlyph, ChevronLeftGlyph, CompactGlyph, ForkChatGlyph, HandOffGlyph, RewindChatGlyph } from "./toolGlyphs";

// The phone's "This chat" in the composer's "+" sheet, as the desktop's "+"
// menu has it (app-shell redesign, owner 2026-12-03): Compact and Hand off
// are one tap; Fork from… and Rewind to… page the sheet to the person's
// messages; "All actions for this chat…" pages it to every action the chat
// has here, with what each does, and under them every command its agent runs,
// each of which goes into the box. The desktop's Actions card floats above the
// box; on the phone a card there would sit under the thumb and the keyboard,
// so it is a page of the same sheet, as the phone's pills open sheets.

const words = copy.panels.agentChat.chatActions;

/** What the "+" sheet's This chat group reads and does. */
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
      return <CompactGlyph color={color} />;
    case "handoff":
      return <HandOffGlyph color={color} />;
    case "fork":
      return <ForkChatGlyph color={color} />;
    case "rewind":
      return <RewindChatGlyph color={color} />;
    default:
      return <ActionsGlyph color={color} />;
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
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const waits = model.running ? words.afterThisTurn : undefined;
  return (
    <View accessibilityLabel={words.thisChat} style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupLabel}>
        {words.thisChat}
      </Text>
      {phoneMenuActions(model.offered).map((id) => (
        <SheetOption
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
        icon={<ActionsGlyph color={colors.textMuted} />}
        label={words.allActions}
        onPress={() => {
          model.onOpenActions();
          onPage("actions");
        }}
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
  onBack,
}: {
  page: ChatActionsPage;
  model: PhoneThisChat;
  onPage: (page: ChatActionsPage) => void;
  onDone: () => void;
  /** Back a page; iOS has no system back, and a tap outside closes the sheet. */
  onBack: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const backRow = (
    <SheetOption
      icon={<ChevronLeftGlyph color={colors.textMuted} />}
      label={copy.phone.conversations.chatActions.back}
      onPress={onBack}
    />
  );
  if (page === "actions") {
    const rows = actionsPageRows(model.offered, model.commands, query, words.name);
    return (
      <View>
        {backRow}
        {/* A few actions need no search; an agent's commands run to dozens. */}
        {model.commands.length > 0 ? (
          <SearchField onChangeText={setQuery} placeholder={words.search} value={query} />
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
        {rows.commands.length > 0 && rows.actions.length > 0 ? <View style={styles.rule} /> : null}
        {rows.commands.map((command) => (
          <SheetOption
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
    return (
      <View>
        {backRow}
        <Text style={styles.lead}>{words.noMessagesYet}</Text>
      </View>
    );
  // Read as the page opens: a page open across midnight keeps its words.
  const now = Date.now();
  const phoneWords = copy.phone.conversations.chatActions;
  return (
    <View>
      {backRow}
      {model.messages.map((message) => {
        // The row is the message's words and its time, nothing more (owner,
        // round 11). A message with pictures or files is listed as it is, and
        // a tap says why the phone leaves it to the desktop: the phone would
        // give it back without them.
        const time = messageTimeLabel(message.createdAt, now, phoneWords.yesterday);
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
    group: {
      paddingTop: space.sm,
    },
    groupLabel: {
      ...typography.micro,
      color: colors.textMuted,
      paddingHorizontal: space.xs,
      paddingBottom: space["2xs"],
    },
    rule: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderSubtle,
      marginVertical: space.xs,
    },
    lead: {
      ...typography.meta,
      color: colors.textMuted,
      paddingHorizontal: space.xs,
      paddingBottom: space.sm,
    },
  });

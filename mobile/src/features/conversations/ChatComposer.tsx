import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ChevronIcon,
  CliLogo,
  CollapseIcon,
  ExpandIcon,
  PlusIcon,
  ScheduleIcon,
  iconSize,
} from "../../components/glyphs";
import { IconButton } from "../../components/IconButton";
import { KeyboardRoom, useFootInset } from "../../components/KeyboardRoom";
import { useReducedMotion } from "../../components/motion";
import { PrimaryButton } from "../../components/PrimaryButton";
import { SendButton } from "../../components/SendButton";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { ComposerOptionsPopout } from "./ComposerOptionsPopout";
import type { PhoneThisChat } from "./ChatActionsSheet";
import type { PhoneKnowledgeBase } from "./KnowledgeBaseSheet";
import { ComposerAttachments, type ComposerAttachment } from "./ComposerAttachments";
import { composerOptionsLabel, type AttachSource, type ComposerOption } from "./composerOptions";
import type { PhoneScheduleMenu } from "../scheduled/schedulePage";
import { QueueGlyph, SendGlyph, SteerGlyph, StopGlyph } from "./toolGlyphs";
import { DictationButton } from "../dictation/DictationButton";
import type { DictationState } from "../dictation/useDictation";
import type { DictationMeter } from "../dictation/useMachineDictation";
import { copy } from "../../../../src/shared/copy";

// The composer's small controls, drawn under the touch floor and padded out
// to it with `touchSlop`: the "+" and the model.
const CONTROL_SIZE = 36;
// The box grows with its words to this height, then scrolls inside.
const INPUT_MAX_HEIGHT = 140;

type ComposerAction = {
  kind: "send" | "stop";
  label: string;
  disabled: boolean;
  onPress: () => void;
  followUp?: "queue" | "steer";
  /** New is scheduling: the send wears the schedule's clock, as the desktop's says Schedule. */
  schedule?: boolean;
  hint?: string;
  onLongPress?: () => void;
};
type ComposerInput = {
  value: string;
  onChangeText: (value: string) => void;
  /** Where the caret stands, for a box that offers rows for what is typed there. */
  onCaret?: (caret: number) => void;
  placeholder: string;
  editable: boolean;
  accessibilityLabel: string;
  /** The box itself, for a screen that puts the keyboard on it. */
  box?: RefObject<TextInput | null>;
};

/**
 * The one composer, New's and the chat's alike (the
 * desktop's New chat composer): one box, rounder than a card, holding the
 * words, the pictures they carry, and on the same ground with no rule between
 * them the controls. Left to right: the "+" (pictures, where the chat takes
 * them), an open chat's MCP and Skills buttons, a tag for each choice that is
 * not the default, New's model picker
 * (the access lives in its pop-out, as the desktop's engine picker keeps it; an
 * open chat's model is on its page), the microphone, and a small round send in the accent, or stop while a reply
 * runs. Every control but the send is a raised neutral one. While a reply runs and words
 * are in the box, the send queues or steers them (drawn as which) and a neutral
 * stop sits beside it, so the reply can still be stopped without emptying the
 * box first.
 *
 * The box is a raised card on the conversation's ground, or on New's painting.
 * `strip`, New's, is the row of pills above it that say where the chat runs.
 *
 * The box stops growing at five or six lines and scrolls inside. Once the
 * words pass that, an expand control sits in the box's top corner and opens
 * the draft full screen (`ComposerEditor`), with the same send and a collapse
 * back.
 */
export function ChatComposer({
  input,
  attachments = [],
  attachmentsLocked = false,
  quotes,
  options,
  tags,
  tools,
  picker,
  dictation,
  action,
  spelled,
  strip,
  stop,
}: {
  input: ComposerInput;
  /** The pictures and files the next message carries. */
  attachments?: readonly ComposerAttachment[];
  attachmentsLocked?: boolean;
  /** The quotes the draft carries, as chips over the words (`QuoteViews.tsx`). */
  quotes?: ReactNode;
  /** What the "+" holds; no rows, no "+". `onSchedule` opens the schedule's own sheet. */
  options?: {
    rows: readonly ComposerOption[];
    disabled: boolean;
    busy: boolean;
    onAttach: (source: AttachSource) => void;
    onSchedule?: () => void;
    /** New's Container row turned on or off. */
    onContainer?: () => void;
    /** The Schedule row's page of quick times; `onSchedule` is then its Custom…. */
    schedule?: PhoneScheduleMenu | null;
    /** An open chat's This chat group (compact, hand off, fork, rewind, all actions). */
    thisChat?: PhoneThisChat | null;
    /** The project's knowledge base on the desktop, set from the pop-out's pages. */
    knowledge?: PhoneKnowledgeBase | null;
  } | null;
  tags?: ReactNode;
  /**
   * What the chat can use, beside the "+": the MCP and Skills buttons
   * (`ChatToolButtons.tsx`), as on the desktop's composer.
   */
  tools?: ReactNode;
  /** The CLI's mark and the model. `onPress` absent: read-only, no chevron. */
  picker?: {
    cli: string | null;
    label: string;
    accessibilityLabel: string;
    onPress?: () => void;
    /** The host's handle on the button, for the pop-out that stands over it, and whether that is open. */
    anchor?: RefObject<View | null>;
    open?: boolean;
    disabled?: boolean;
    /**
     * The CLI's mark and the chevron alone, the model's name left to the
     * accessible label: while a tag shares the row, a name cut down to "O…"
     * says nothing and takes the tag's room.
     */
    compact?: boolean;
  } | null;
  /**
   * The microphone. Recording for a desktop, `meter` is the voice's level and
   * clock; `retry` says a recording that the desktop did not write out waits
   * for the next tap.
   */
  dictation: {
    state: DictationState;
    onToggle: () => void;
    disabled: boolean;
    meter?: DictationMeter | null;
    retry?: boolean;
  };
  /** `followUp`: what a send mid-turn does, drawn on the send; a long press does the other. */
  action: ComposerAction;
  /**
   * In words, in place of the send: Resume while the box is empty and a Stop holds messages back, or what
   * else the send does while a request waits.
   */
  spelled?: Pick<ComposerAction, "label" | "disabled" | "onPress"> | null;
  strip?: ReactNode;
  /** A stop beside the send, while a reply runs and the box holds words. */
  stop?: { label: string; disabled: boolean; onPress: () => void } | null;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const plus = useRef<View>(null);
  const rows = options?.rows ?? [];
  const optionsLabel =
    options?.thisChat || options?.knowledge
      ? copy.workspace.agentComposer.composerPlusMenu.options
      : composerOptionsLabel(rows);
  // Whether the words have outgrown the box, and whether they are open full screen.
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const expandable = overflowing && input.value.length > 0;
  return (
    <View style={styles.wrap}>
      {strip}
      <View style={styles.box}>
        <TextInput
          accessibilityLabel={input.accessibilityLabel}
          editable={input.editable}
          multiline
          onChangeText={input.onChangeText}
          onSelectionChange={input.onCaret ? (event) => input.onCaret?.(event.nativeEvent.selection.end) : undefined}
          onContentSizeChange={(event) => setOverflowing(event.nativeEvent.contentSize.height > INPUT_MAX_HEIGHT)}
          placeholder={input.placeholder}
          placeholderTextColor={colors.textSubtle}
          scrollEnabled
          style={[styles.input, styles.inputGrow, expandable ? styles.inputBesideExpand : null]}
          value={input.value}
          ref={input.box}
        />
        {expandable ? (
          <Pressable
            accessibilityHint={copy.phone.conversations.chatComposer.opensTheMessageFullScreen}
            accessibilityLabel={copy.phone.conversations.chatComposer.expandTheMessage}
            accessibilityRole="button"
            hitSlop={touchSlop(CONTROL_SIZE, CONTROL_SIZE)}
            onPress={() => setExpanded(true)}
            style={({ pressed }) => [styles.round, styles.expand, pressed ? styles.pressed : null]}
          >
            <ExpandIcon size={iconSize.sm} tone="textMuted" />
          </Pressable>
        ) : null}

        {quotes}
        <ComposerAttachments attachments={attachments} locked={attachmentsLocked} />

        <View style={styles.controls}>
          {/* The "+", the MCP and Skills buttons and the tags take what the
            controls at the end leave, and wrap onto a second line rather
            than pushing the send off a narrow phone. */}
          <View style={styles.leading}>
            {(rows.length || options?.thisChat || options?.knowledge) && options ? (
              <Pressable
                accessibilityLabel={options.busy ? copy.phone.conversations.chatComposer.addingAPicture : optionsLabel}
                accessibilityRole="button"
                accessibilityState={{ disabled: options.disabled, expanded: optionsOpen }}
                disabled={options.disabled}
                hitSlop={touchSlop(CONTROL_SIZE, CONTROL_SIZE)}
                onPress={() => setOptionsOpen(true)}
                ref={plus}
                style={({ pressed }) => [styles.round, pressed || optionsOpen ? styles.pressed : null]}
              >
                <PlusIcon size={iconSize.sm} tone="textMuted" />
              </Pressable>
            ) : null}
            {tools}
            {tags}
          </View>
          {picker ? (
            <Pressable
              accessibilityLabel={picker.accessibilityLabel}
              accessibilityRole="button"
              accessibilityState={{ disabled: !picker.onPress || !!picker.disabled, expanded: !!picker.open }}
              disabled={!picker.onPress || picker.disabled}
              hitSlop={touchSlop(CONTROL_SIZE)}
              onPress={picker.onPress}
              ref={picker.anchor}
              style={({ pressed }) => [styles.picker, picker.compact ? styles.pickerCompact : null, pressed || picker.open ? styles.pressed : null]}
            >
              <CliLogo cli={picker.cli} size={picker.compact ? iconSize.sm : iconSize.xs} />
              {picker.compact ? null : (
                <Text numberOfLines={1} style={[styles.pickerText, picker.disabled ? styles.pickerOff : null]}>
                  {picker.label}
                </Text>
              )}
              {picker.onPress ? <ChevronIcon direction="down" size={iconSize.xs - 2} tone="textSubtle" /> : null}
            </Pressable>
          ) : null}
          <DictationButton
            disabled={dictation.disabled}
            meter={dictation.meter}
            onPress={dictation.onToggle}
            retry={dictation.retry}
            state={dictation.state}
          />
          {stop ? (
            <Pressable
              accessibilityLabel={stop.label}
              accessibilityRole="button"
              accessibilityState={{ disabled: stop.disabled }}
              disabled={stop.disabled}
              hitSlop={touchSlop(CONTROL_SIZE, CONTROL_SIZE)}
              onPress={stop.onPress}
              style={({ pressed }) => [styles.round, pressed ? styles.pressed : null]}
            >
              <StopGlyph color={colors.textMuted} size={iconSize.sm} />
            </Pressable>
          ) : null}
          {spelled ? (
            <PrimaryButton disabled={spelled.disabled} label={spelled.label} onPress={spelled.onPress} />
          ) : (
            <SendButton
              disabled={action.disabled}
              hint={action.hint}
              label={action.label}
              onLongPress={action.onLongPress}
              onPress={action.onPress}
              renderIcon={(ink) => actionGlyph(action, colors[ink])}
              variant={action.kind}
            />
          )}
        </View>
      </View>
      <ComposerEditor action={action} input={input} onCollapse={() => setExpanded(false)} visible={expanded} />
      {options && optionsOpen ? (
        <ComposerOptionsPopout
          anchor={() => plus.current}
          knowledge={options.knowledge}
          label={optionsLabel}
          onAttach={(source) => {
            setOptionsOpen(false);
            options.onAttach(source);
          }}
          onClose={() => setOptionsOpen(false)}
          onContainer={options.onContainer}
          onSchedule={() => {
            setOptionsOpen(false);
            options.onSchedule?.();
          }}
          rows={rows}
          schedule={options.schedule}
          thisChat={options.thisChat}
        />
      ) : null}
    </View>
  );
}

function actionGlyph(action: ComposerAction, color: string) {
  if (action.kind === "stop") return <StopGlyph color={color} size={iconSize.sm} />;
  if (action.schedule) return <ScheduleIcon ink={color} size={iconSize.sm} />;
  if (action.followUp === "steer") return <SteerGlyph color={color} size={iconSize.sm} />;
  if (action.followUp === "queue") return <QueueGlyph color={color} size={iconSize.sm} />;
  return <SendGlyph color={color} size={iconSize.sm} />;
}

/**
 * The draft full screen: the same words, bound to the same draft, with
 * collapse at the top left and the composer's own send (queue or steer,
 * long press and all) at the top right, clear of the keyboard. Sending
 * collapses it, as does the system back.
 */
function ComposerEditor({
  visible,
  input,
  action,
  onCollapse,
}: {
  visible: boolean;
  input: ComposerInput;
  action: ComposerAction;
  onCollapse: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const footInset = useFootInset();
  const reducedMotion = useReducedMotion();
  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onRequestClose={onCollapse} visible={visible}>
      <KeyboardRoom ownWindow style={styles.editorWrap}>
        <View
          accessibilityViewIsModal
          style={[
            styles.editor,
            {
              paddingTop: insets.top,
              paddingBottom: footInset + space.sm,
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          <View style={styles.editorBar}>
            <IconButton
              icon={<CollapseIcon size={iconSize.md} tone="textPrimary" />}
              label={copy.phone.conversations.chatComposer.collapseTheMessage}
              onPress={onCollapse}
            />
            <View style={styles.grow} />
            <SendButton
              disabled={action.disabled}
              hint={action.hint}
              label={action.label}
              onLongPress={
                action.onLongPress
                  ? () => {
                      action.onLongPress?.();
                      onCollapse();
                    }
                  : undefined
              }
              onPress={() => {
                action.onPress();
                if (action.kind === "send") onCollapse();
              }}
              renderIcon={(ink) => actionGlyph(action, colors[ink])}
              variant={action.kind}
            />
          </View>
          <TextInput
            accessibilityLabel={input.accessibilityLabel}
            autoFocus
            editable={input.editable}
            multiline
            onChangeText={input.onChangeText}
            placeholder={input.placeholder}
            placeholderTextColor={colors.textSubtle}
            scrollEnabled
            style={[styles.input, styles.editorInput]}
            value={input.value}
          />
        </View>
      </KeyboardRoom>
    </Modal>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    // The gap that an open chat keeps between its own pills and the box.
    wrap: { gap: space.sm },
    box: {
      borderRadius: radius.composer,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.composerSurface,
      boxShadow: depth.float,
      paddingTop: space.lg,
      paddingBottom: space.sm,
      gap: space.sm,
    },
    input: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
      paddingHorizontal: space.xl,
      paddingVertical: 0,
      textAlignVertical: "top",
    },
    // An explicit line height and top alignment keep the box as tall as the
    // lines it draws: measured against the body style's line height with the
    // size raised to 16, a long message spilled past the box and the row
    // under it was drawn over its last lines.
    inputGrow: { lineHeight: 22, minHeight: 24, maxHeight: INPUT_MAX_HEIGHT },
    // Room for the expand control in the box's top corner, so it covers no words.
    inputBesideExpand: { paddingRight: space.xs + CONTROL_SIZE },
    expand: { position: "absolute", top: space["2xs"], right: space["2xs"] },
    editorWrap: { flex: 1, backgroundColor: colors.bgApp },
    editor: { flex: 1 },
    editorBar: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: space.sm,
      paddingVertical: space["2xs"],
    },
    editorInput: { flex: 1, lineHeight: 24, paddingTop: space.md },
    controls: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      paddingHorizontal: space.sm,
      minWidth: 0,
    },
    grow: { flex: 1 },
    // Grows into the room the controls at the end leave, and shrinks and
    // wraps before they would be pushed off the box.
    leading: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: space["2xs"],
      flexGrow: 1,
      flexShrink: 1,
      minWidth: CONTROL_SIZE,
    },
    // Raised off the composer's paper. The send is the one accent fill.
    round: {
      width: CONTROL_SIZE,
      height: CONTROL_SIZE,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: { backgroundColor: colors.controlFillPressed },
    // Gives way before the send does: a long model name ellipsizes.
    picker: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      height: CONTROL_SIZE,
      paddingHorizontal: space.md,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      flexShrink: 1,
      minWidth: 0,
    },
    // The mark and chevron only: it keeps its size, and the tag gives way.
    pickerCompact: {
      flexShrink: 0,
      gap: space["2xs"],
    },
    pickerText: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textDefault,
      flexShrink: 1,
    },
    pickerOff: { color: colors.textSubtle },
  });
};

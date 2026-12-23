import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { chatReasoningEfforts } from "../../../../../src/shared/chat-reasoning-efforts";
import { copy } from "../../../../../src/shared/copy";
import { ChevronIcon, CliLogo, CloseIcon } from "../../../components/glyphs";
import { useTheme } from "../../../theme/ThemeProvider";
import { controlSize, fontWeight, iconSize, radius, raisedControl, space, touchSlop, typography } from "../../../theme/tokens";
import { ModelPickerSheet } from "../../conversations/ModelPickerSheet";
import type { CliRuntime } from "../../conversations/launchLogic";
import { keptEffort, modelLevels, newChatProviders } from "../../conversations/modelPickerLogic";
import { formatScheduleTime, parseScheduleTime } from "../../scheduled/scheduleEditor";
import { minutesOfDay, withMinutesOfDay } from "../../scheduled/sendTime";
import {
  callbackOf,
  dayWords,
  decodeAgentChoice,
  encodeAgentChoice,
  pickedAgentChoice,
  shiftDays,
  todayAt,
  withinBounds,
  type AgentChoice,
} from "../panelLogic";
import { editAckOf, useHostValue, usePanelView } from "./context";
import { useNestedSheet } from "./nestedSheet";

// A surface panel's AgentPicker and DateTimeInput on the phone, drawn with
// the phone's own model picker and the schedule editor's time field.

type Props = { node: ComponentNode; path: string };

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** The runtimes as a chat runs them: one whose chat takes no effort offers none. */
function chatRuntimes(runtimes: readonly CliRuntime[]): CliRuntime[] {
  return runtimes.map(({ reasoningLevels, ...runtime }) =>
    reasoningLevels && chatReasoningEfforts(runtime.id).length ? { ...runtime, reasoningLevels } : runtime,
  );
}

/**
 * The phone's model picker for a panel. The runtimes are the desktop's own
 * list, never the panel's, and the panel hears only the person's choice.
 */
export function AgentPickerView({ node }: Props) {
  const view = usePanelView();
  const theme = useTheme();
  const { colors } = theme;
  const callback = callbackOf(node.props.onChange);
  const given = text(node.props.cli);
  const host = useHostValue<string>({
    value: given
      ? encodeAgentChoice({
          cli: given,
          ...(text(node.props.model) ? { model: text(node.props.model) } : {}),
          ...(text(node.props.effort) ? { effort: text(node.props.effort) } : {}),
        })
      : undefined,
    defaultValue: undefined,
    fallback: "",
    acked: editAckOf(node),
    callback,
    send: (id, value, edit) => view.send(id, [decodeAgentChoice(value)], edit),
  });
  const [open, setOpen] = useState(false);
  const providers = useMemo(() => newChatProviders(chatRuntimes(view.runtimes)), [view.runtimes]);
  const label = String(node.props.label ?? "");
  // With no choice of the panel's yet, the trigger asks for one. Nothing is chosen or sent for the person: the
  // panel would hold no agent while the screen showed one.
  const choice: AgentChoice | null = decodeAgentChoice(host.value);
  // With no onChange the panel takes no choice, so the person is not offered one.
  const disabled = node.props.disabled === true || view.inert || host.readOnly || !callback;
  if (open && disabled) setOpen(false);
  const noneHere = !choice && providers.length === 0;
  const sheet = useNestedSheet(open && !noneHere);
  if (noneHere) {
    return (
      <View accessibilityLabel={label} style={[styles.trigger, raisedControl(theme), styles.off]}>
        <Text style={[typography.meta, { color: colors.textMuted }]}>{copy.extensions.components.componentsAgentPicker.noneHere}</Text>
      </View>
    );
  }
  const provider = choice ? (providers.find((entry) => entry.cli === choice.cli) ?? null) : null;
  const levels = modelLevels(provider, choice?.model ?? null);
  const row = choice ? (provider?.rows.find((entry) => entry.model === (choice.model ?? null)) ?? null) : null;
  const words = choice ? (row?.name ?? provider?.label ?? choice.cli) : copy.extensions.components.componentsAgentPicker.choose;
  const change = (next: AgentChoice) => {
    if (!view.inert) host.change(encodeAgentChoice(next));
  };
  return (
    <>
      <Pressable
        accessibilityLabel={`${label}, ${words}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.trigger,
          raisedControl(theme),
          pressed ? { backgroundColor: colors.controlFillPressed } : null,
          disabled ? styles.off : null,
        ]}
      >
        {choice ? <CliLogo cli={choice.cli} size={iconSize.sm} /> : null}
        <Text numberOfLines={1} style={[typography.meta, styles.shrink, { color: colors.textPrimary, fontWeight: fontWeight.medium }]}>
          {words}
        </Text>
        <ChevronIcon direction="down" size={iconSize.xs} />
      </Pressable>
      <ModelPickerSheet
        visible={sheet.visible}
        onClose={() => setOpen(false)}
        onDismiss={sheet.onDismiss}
        title={label}
        providers={providers}
        selection={{ cli: choice?.cli ?? null, model: choice?.model ?? null }}
        onSelect={(next) => {
          if (next.cli === null) return;
          // The effort goes with the choice as the new model can run it, or `create` would refuse it.
          const { effort, ...picked } = pickedAgentChoice(choice, next.cli, next.model);
          const kept = keptEffort(modelLevels(providers.find((entry) => entry.cli === next.cli) ?? null, next.model), effort ?? null);
          change({ ...picked, ...(kept ? { effort: kept } : {}) });
        }}
        effort={
          choice && provider && levels.length
            ? {
                levels,
                value: keptEffort(levels, choice.effort ?? null),
                defaultLevel: provider.defaultLevel,
                onChange: (effort) =>
                  change({ cli: choice.cli, ...(choice.model ? { model: choice.model } : {}), ...(effort ? { effort } : {}) }),
              }
            : null
        }
      />
    </>
  );
}

/** A time of day to start from while there is no moment yet: the schedule editor's own default. */
const DEFAULT_MINUTES = 9 * 60;

const moment = (value: unknown): number | null | undefined =>
  value === null ? null : typeof value === "number" ? value : undefined;

/**
 * A moment, as a day that steps back and forth and a typed time of day, in
 * this phone's zone. The panel gets back the instant, which means the same
 * moment wherever its worker runs. Each change is brought inside `min` and
 * `max`, and goes out numbered by the edit protocol.
 */
export function DateTimeInputView({ node }: Props) {
  const view = usePanelView();
  const theme = useTheme();
  const { colors } = theme;
  const state = useHostValue<number | null>({
    value: moment(node.props.value),
    defaultValue: moment(node.props.defaultValue),
    fallback: null,
    acked: editAckOf(node),
    callback: callbackOf(node.props.onChange),
    send: (id, at, edit) => view.send(id, [at], edit),
  });
  const min = typeof node.props.min === "number" ? node.props.min : undefined;
  const max = typeof node.props.max === "number" ? node.props.max : undefined;
  const label = String(node.props.label ?? "");
  const invalid = node.props.invalid === true;
  const locked = node.props.disabled === true || state.readOnly || view.inert;
  const at = state.value;
  const t = copy.extensions.components.componentsDateTime;

  const commit = (next: number | null) => {
    if (locked) return;
    if (next === null) {
      if (at !== null) state.change(null);
      return;
    }
    // With no whole minute between the bounds, the change is refused.
    const bounded = withinBounds(next, min, max);
    if (bounded !== null && bounded !== at) state.change(bounded);
  };
  const border = invalid ? colors.toneError : colors.cardRing;
  const now = Date.now();
  return (
    <View accessibilityLabel={label} style={styles.dateField}>
      {node.props.labelHidden === true ? null : (
        <Text style={[typography.meta, { color: colors.textDefault, fontWeight: fontWeight.medium }]}>{label}</Text>
      )}
      {at === null ? (
        <Pressable
          accessibilityLabel={`${label}, ${copy.phone.panels.chooseDay}`}
          accessibilityRole="button"
          accessibilityState={{ disabled: locked }}
          disabled={locked}
          onPress={() => commit(todayAt(Date.now(), DEFAULT_MINUTES))}
          style={({ pressed }) => [styles.trigger, { borderColor: border }, pressed ? { backgroundColor: colors.bgHover } : null, locked ? styles.off : null]}
        >
          <Text style={[typography.meta, { color: colors.textMuted }]}>{copy.phone.panels.chooseDay}</Text>
        </Pressable>
      ) : (
        <View style={styles.dateRow}>
          <View style={[styles.day, raisedControl(theme), { borderColor: border }, locked ? styles.off : null]}>
            <DayStep label={copy.phone.scheduled.scheduleSheet.theDayBefore} direction="left" disabled={locked} onPress={() => commit(shiftDays(at, -1))} />
            <Text accessibilityLabel={t.day(label)} style={[typography.meta, styles.dayWords, { color: colors.textPrimary }]}>
              {dayWords(at, now, view.locale)}
            </Text>
            <DayStep label={copy.phone.scheduled.scheduleSheet.theDayAfter} direction="right" disabled={locked} onPress={() => commit(shiftDays(at, 1))} />
          </View>
          <TimeOfDay
            minutes={minutesOfDay(at)}
            label={t.time(label)}
            disabled={locked}
            border={border}
            onChange={(minutes) => commit(withMinutesOfDay(at, minutes))}
          />
          {locked ? null : (
            <Pressable
              accessibilityLabel={t.clear(label)}
              accessibilityRole="button"
              hitSlop={touchSlop(controlSize.xs, controlSize.xs)}
              onPress={() => commit(null)}
              style={({ pressed }) => [styles.clear, pressed ? { backgroundColor: colors.bgHover } : null]}
            >
              <CloseIcon size={iconSize.sm} />
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function DayStep({ label, direction, disabled, onPress }: { label: string; direction: "left" | "right"; disabled: boolean; onPress: () => void }) {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={touchSlop(controlSize.xs, controlSize.xs)}
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed ? { backgroundColor: colors.bgHover } : null]}
    >
      <ChevronIcon direction={direction} size={iconSize.sm} />
    </Pressable>
  );
}

/**
 * One time of day, typed as the schedule editor's is: "9", "9:30", "9pm",
 * "21:00". Read when the keyboard is done or focus leaves; one that does not
 * read goes back to what it was.
 */
function TimeOfDay({
  minutes,
  label,
  disabled,
  border,
  onChange,
}: {
  minutes: number;
  label: string;
  disabled: boolean;
  border: string;
  onChange: (minutes: number) => void;
}) {
  const theme = useTheme();
  const { colors } = theme;
  const shown = formatScheduleTime(minutes);
  const words = `${shown.clock} ${shown.meridiem}`;
  const [draft, setDraft] = useState(words);
  useEffect(() => setDraft(words), [words]);
  const commit = () => {
    const read = parseScheduleTime(draft, shown.meridiem);
    if (read === null) setDraft(words);
    else if (read !== minutes) onChange(read);
    else setDraft(words);
  };
  return (
    <TextInput
      accessibilityLabel={label}
      autoCorrect={false}
      editable={!disabled}
      onBlur={commit}
      onChangeText={setDraft}
      onSubmitEditing={commit}
      returnKeyType="done"
      selectTextOnFocus
      style={[typography.meta, styles.time, raisedControl(theme), { color: colors.textPrimary, borderColor: border }, disabled ? styles.off : null]}
      value={draft}
    />
  );
}

const styles = StyleSheet.create({
  off: { opacity: 0.45 },
  shrink: { flexShrink: 1 },
  trigger: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: space.xs,
    minHeight: controlSize.sm,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    borderWidth: 1,
    maxWidth: "100%",
  },
  dateField: { gap: space["2xs"] },
  dateRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  day: { flexDirection: "row", alignItems: "center", borderRadius: radius.control, borderWidth: 1, minHeight: controlSize.sm },
  dayWords: { fontVariant: ["tabular-nums"], paddingHorizontal: space["2xs"] },
  step: { width: controlSize.xs, height: controlSize.xs, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
  time: {
    fontVariant: ["tabular-nums"],
    minHeight: controlSize.sm,
    minWidth: 96,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  clear: { width: controlSize.xs, height: controlSize.xs, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});

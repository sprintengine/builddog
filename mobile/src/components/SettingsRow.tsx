import { Children, isValidElement, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { WorkingMark } from "./WorkingMark";
import { FocusRing, useFocusRing } from "./FocusRing";
import { CheckIcon, ChevronIcon, iconSize } from "./glyphs";
import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, raisedCard, raisedControl, space, typography, type Theme, fontWeight } from "../theme/tokens";

/**
 * The settings row: a glyph on a raised tile, a title, and a value or a
 * control on the right, the shape a phone's own settings screens have taught
 * people to scan. Rows sit together in one `SettingsCard`.
 *
 * A row's own long text goes in `meta`, under the title, the way the mockup's
 * Account row carries a name over an address. `value` is for the SHORT
 * right-hand facts — a count, "System", "Dark". The two are not
 * interchangeable: a long string in the value slot squeezes the title out of
 * existence, which is exactly what a 35-character hostname did to "Signed in".
 *
 * The multi-row explainer stays `SettingsNote` under the row, not `meta`: the
 * mockup gives exactly one row an explainer, and a meta slot used for that on
 * every row invites five.
 */
export function SettingsRow({
  icon,
  title,
  meta,
  metaWraps = false,
  value,
  valueTone,
  chevron = false,
  control,
  onPress,
  accessibilityLabel,
  accessibilityHint,
}: {
  icon?: ReactNode;
  title: string;
  /** A second line under the title, for text too long to sit on the right. */
  meta?: string;
  /** The second line says what to do about something, so it is shown whole rather than cut at one line. */
  metaWraps?: boolean;
  /** SHORT right-hand display value — a count, "System". Never a URL or a sentence. */
  value?: string;
  /** `warn` for a value that says something needs doing. */
  valueTone?: "warn";
  chevron?: boolean;
  /** A control that owns its own tap (a Toggle). Rows with one are not pressable. */
  control?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const styles = useThemedStyles(createStyles);
  const { focused, focusProps } = useFocusRing();

  const content = (
    <>
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <View style={styles.text}>
        {/* Two lines, not one: a settings label is a sentence ("Steer while an
            agent works"), and a wrapped label reads where a clipped one
            does not. Short titles are unaffected. */}
        <Text numberOfLines={2} style={styles.title}>
          {title}
        </Text>
        {meta ? (
          <Text numberOfLines={metaWraps ? undefined : 1} style={styles.meta}>
            {meta}
          </Text>
        ) : null}
      </View>
      {value ? (
        // `flexShrink` so the value yields first when the row is tight. The
        // title is the row's identity; the value is its state, and a clipped
        // "Syst…" beside a whole label is the right trade of the two.
        <Text numberOfLines={1} style={[styles.value, valueTone === "warn" ? styles.valueWarn : null]}>
          {value}
        </Text>
      ) : null}
      {control}
      {chevron ? <ChevronIcon direction="right" size={iconSize.sm} tone="textSubtle" /> : null}
    </>
  );

  if (!onPress) {
    return <View style={styles.row}>{content}</View>;
  }

  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityRole="button"
      onPress={onPress}
      {...focusProps}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      {content}
      {focused ? <FocusRing radius={radius.overlay} /> : null}
    </Pressable>
  );
}

/** A run of settings rows on one raised card, with a hairline between each two. */
export function SettingsCard({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.card}>
      {Children.toArray(children).map((child, index) => (
        <View key={isValidElement(child) && child.key !== null ? child.key : index} style={index ? styles.cardDivider : null}>
          {child}
        </View>
      ))}
    </View>
  );
}

/**
 * One of a few choices on a screen of its own (Appearance, Group chats): a
 * row with a check, filled while chosen. Rows rather than a segmented tray,
 * where the screen has room for them. `sub` is a short line under the label,
 * for a choice that needs one to say what is different.
 */
export function SettingsChoice({
  label,
  sub,
  selected,
  onPress,
  accessibilityLabel,
  disabled = false,
  saving = false,
}: {
  label: string;
  sub?: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  /** Chosen, and on its way to where it is kept. */
  saving?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled, busy: saving }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, selected ? styles.choiceOn : null, pressed && !selected ? styles.pressed : null]}
    >
      {sub ? (
        <View style={styles.choiceText}>
          <Text style={styles.choiceLabel}>{label}</Text>
          <Text style={styles.choiceSub}>{sub}</Text>
        </View>
      ) : (
        <Text style={styles.choiceLabel}>{label}</Text>
      )}
      {saving ? <WorkingMark size={14} /> : selected ? <CheckIcon size={iconSize.sm} tone="textPrimary" /> : null}
    </Pressable>
  );
}

/** The grey label over a run of rows. */
export function SettingsGroupLabel({ children }: { children: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Text accessibilityRole="header" style={styles.group}>
      {children}
    </Text>
  );
}

/** The one grey line under the one row that needs explaining. */
export function SettingsNote({ children, centered = false }: { children: string; centered?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return <Text style={[styles.note, centered ? styles.noteCentered : null]}>{children}</Text>;
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    card: { ...raisedCard(theme), overflow: "hidden" },
    cardDivider: { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
    row: {
      position: "relative",
      flexDirection: "row",
      alignItems: "center",
      gap: space.lg,
      minHeight: 56,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    pressed: {
      backgroundColor: colors.bgHover,
    },
    icon: {
      width: 36,
      height: 36,
      borderRadius: radius.control,
      alignItems: "center",
      justifyContent: "center",
      ...raisedControl(theme),
    },
    text: {
      flex: 1,
      minWidth: 0,
      gap: space["3xs"],
    },
    title: {
      ...typography.body,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
    },
    meta: {
      ...typography.meta,
      color: colors.textMuted,
    },
    value: {
      ...typography.body,
      color: colors.textMuted,
      fontVariant: ["tabular-nums"],
      flexShrink: 1,
      textAlign: "right",
    },
    valueWarn: { ...typography.meta, color: colors.toneWarn },
    choice: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 56,
      paddingHorizontal: space.lg,
      paddingVertical: space.lg,
    },
    choiceOn: {
      backgroundColor: colors.bgSelected,
    },
    choiceLabel: {
      ...typography.body,
      fontSize: 17,
      color: colors.textPrimary,
    },
    choiceText: {
      flex: 1,
      gap: space["3xs"],
    },
    choiceSub: {
      ...typography.meta,
      color: colors.textMuted,
    },
    group: {
      ...typography.meta,
      color: colors.textMuted,
      paddingHorizontal: space["2xs"],
      paddingTop: space.lg,
      paddingBottom: space["2xs"],
    },
    note: {
      ...typography.meta,
      color: colors.textSubtle,
      paddingHorizontal: space["2xs"],
      paddingTop: space["2xs"],
    },
    noteCentered: {
      textAlign: "center",
    },
  });
};

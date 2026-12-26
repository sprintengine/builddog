import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { CheckIcon, ChevronIcon, iconSize } from "./glyphs";
import { SHEET_ROW_REACH, useInSheet } from "./BottomSheet";
import { useInPopout } from "./Popout";
import { Toggle } from "./Toggle";
import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, raisedControl, space, typography, type Theme } from "../theme/tokens";

interface SheetOptionProps {
  label: string;
  /** The line under the label: what choosing this actually does. */
  sub?: string;
  /**
   * Whether this row is the current answer. A sheet that offers actions rather
   * than a choice — "Photo, Camera, File" — passes false throughout and simply
   * never draws the tick.
   */
  selected?: boolean;
  onPress: () => void;
  /** A leading glyph, for a sheet of actions ("Choose photos", "Take a photo"). */
  icon?: ReactNode;
  /** Off, with `sub` saying why: a row that is there but cannot be taken now. */
  disabled?: boolean;
  /**
   * A short word at the row's end, on the label's line rather than under it:
   * a past message's time, where the row is the time and the message and
   * nothing more.
   */
  aside?: string;
  /** Clamp the label to this many lines; it wraps freely when absent. */
  labelLines?: number;
  /** What a screen reader says for the row, where the label alone is not all of it; the label when absent. */
  readAs?: string;
  /**
   * A standing setting rather than an action: the row ends in a switch in
   * this state, and a tap anywhere on it flips the switch.
   */
  switchedOn?: boolean;
  /** An action that destroys something, such as Delete: its label in the error tone. */
  danger?: boolean;
  /** The row leads to a page or a list of its own, and ends in a chevron. */
  opens?: boolean;
  /** One of the rows that open: the place that is in use now. It has the chosen one's fill, and keeps its chevron. */
  current?: boolean;
  /** Drawn as a row that is off, though it can still be pressed: a desktop that is not answering. */
  muted?: boolean;
}

/**
 * A row inside a `BottomSheet` or a `Popout`: label, optional sub-line, and a
 * tick when it is the chosen one. A pop-out is a small thing, so there the row
 * is closer and its glyph stands on no tile.
 */
export function SheetOption({
  label,
  sub,
  selected = false,
  onPress,
  icon,
  disabled = false,
  aside,
  labelLines,
  readAs,
  switchedOn,
  danger = false,
  opens = false,
  current = false,
  muted = false,
}: SheetOptionProps) {
  const isSwitch = switchedOn !== undefined;
  const styles = useThemedStyles(createStyles);
  const inPopout = useInPopout();
  const inSheet = useInSheet() && !inPopout;
  const filled = selected || current;
  const off = disabled || muted;
  return (
    <Pressable
      accessibilityLabel={readAs ?? label}
      accessibilityRole={isSwitch ? "switch" : "button"}
      accessibilityState={isSwitch ? { checked: switchedOn, disabled } : { selected: filled, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        inPopout ? styles.optionInPopout : null,
        inSheet ? styles.optionInSheet : null,
        filled ? styles.optionOn : null,
        pressed && !filled && !disabled ? styles.optionPressed : null,
      ]}
    >
      {icon ? <View style={[inPopout ? null : styles.iconTile, off ? styles.iconOff : null]}>{icon}</View> : null}
      <View style={styles.optionText}>
        <Text
          numberOfLines={labelLines}
          style={[
            styles.optionLabel,
            danger ? styles.optionLabelDanger : null,
            off ? styles.optionLabelOff : null,
          ]}
        >
          {label}
        </Text>
        {sub ? <Text style={styles.optionSub}>{sub}</Text> : null}
      </View>
      {aside ? (
        <Text style={[styles.optionAside, off ? styles.optionLabelOff : null]}>
          {aside}
        </Text>
      ) : null}
      {selected ? <CheckIcon size={iconSize.sm} tone="textPrimary" /> : null}
      {opens && !selected ? <ChevronIcon direction="right" size={iconSize.sm} tone="textSubtle" /> : null}
      {/* Drawn only: the row is the control, and says its state itself. */}
      {isSwitch ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
          <Toggle disabled={disabled} label={label} onValueChange={() => undefined} value={switchedOn} />
        </View>
      ) : null}
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      minHeight: 48,
      borderRadius: radius.overlay,
      paddingHorizontal: space.lg,
      paddingVertical: space.lg,
    },
    optionInPopout: {
      gap: space.lg,
      minHeight: 46,
      paddingVertical: space.sm,
    },
    // Its words under the sheet's title, its fill out past them.
    optionInSheet: {
      marginHorizontal: -SHEET_ROW_REACH,
    },
    // The chosen one is a soft neutral fill with a check, as on the desktop.
    optionOn: {
      backgroundColor: colors.bgSelected,
    },
    optionPressed: {
      backgroundColor: colors.bgHover,
    },
    optionText: {
      flex: 1,
      minWidth: 0,
      gap: space["3xs"],
    },
    optionLabel: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
    },
    optionLabelDanger: {
      color: colors.toneError,
    },
    optionSub: {
      ...typography.meta,
      color: colors.textSubtle,
    },
    optionAside: {
      ...typography.meta,
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
    },
    optionLabelOff: {
      color: colors.textDisabled,
    },
    iconTile: {
      width: 32,
      height: 32,
      borderRadius: radius.control,
      ...raisedControl(theme),
      alignItems: "center",
      justifyContent: "center",
    },
    iconOff: {
      opacity: 0.5,
    },
  });
};

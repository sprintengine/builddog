import { type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { copy } from "../../../src/shared/copy";
import { useThemedStyles } from "../theme/ThemeProvider";
import { fontWeight, radius, raisedCard, raisedControl, space, typography, type Theme } from "../theme/tokens";
import { iconSize, RemoteMachineGlyph } from "./glyphs";
import { StatusShape } from "./glyphs/StatusShape";
import { PrimaryButton } from "./PrimaryButton";

export interface StateAction {
  label: string;
  onPress: () => void;
  /** What it does is under way: say so in `label`. */
  busy?: boolean;
}

/**
 * What a screen shows where it has nothing to show: a mark, what is so, why or
 * what to do about it, and the one thing to press. Every empty list and every
 * failed read is one of these, so that none of them is a lone sentence with
 * no way on.
 */
export function StateBlock({
  icon,
  failed = false,
  title,
  body,
  action,
  second,
}: {
  /** The mark of what would be here. A failure has its own. */
  icon?: ReactNode;
  failed?: boolean;
  title: string;
  body?: string | null;
  action?: StateAction | null;
  /** The other way on, quieter. */
  second?: StateAction | null;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityRole={failed ? "alert" : undefined} style={styles.block}>
      {icon || failed ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.tile}>
          {icon ?? <StatusShape size={iconSize.md} tone="danger" />}
        </View>
      ) : null}
      <View style={styles.words}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {body ? <Text style={styles.body}>{body}</Text> : null}
      </View>
      {action || second ? (
        <View style={styles.actions}>
          {action ? (
            <PrimaryButton
              busy={action.busy}
              label={action.label}
              onPress={action.onPress}
              variant={failed ? "secondary" : "primary"}
            />
          ) : null}
          {second ? <PrimaryButton busy={second.busy} label={second.label} onPress={second.onPress} variant="ghost" /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Desktops that did not answer: which, what to check on them, and a way to ask again. */
export function CantReach({
  names,
  onRetry,
  retrying = false,
  second,
}: {
  names: readonly string[];
  onRetry?: () => void;
  retrying?: boolean;
  second?: StateAction | null;
}) {
  const words = copy.phone.components.cantReach;
  return (
    <StateBlock
      action={onRetry ? { label: retrying ? words.trying : words.tryAgain, onPress: onRetry, busy: retrying } : null}
      body={words.check(names.length)}
      failed
      icon={<RemoteMachineGlyph size={iconSize.md} tone="toneError" />}
      second={second}
      title={words.title(names)}
    />
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    block: {
      ...raisedCard(theme),
      alignItems: "center",
      gap: space.lg,
      paddingHorizontal: space["2xl"],
      paddingVertical: space["3xl"],
    },
    tile: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.overlay,
      ...raisedControl(theme),
    },
    words: {
      gap: space.xs,
      maxWidth: 320,
    },
    title: {
      ...typography.body,
      fontSize: 17,
      lineHeight: 22,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
      textAlign: "center",
    },
    body: {
      ...typography.body,
      color: colors.textMuted,
      textAlign: "center",
    },
    actions: {
      alignSelf: "stretch",
      gap: space.sm,
      paddingTop: space.xs,
    },
  });
};

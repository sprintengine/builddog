import { type ReactNode, type Ref } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

import { useTheme, useThemedStyles } from "../theme/ThemeProvider";
import { fontWeight, radius, raisedControl, space, typography, type Theme } from "../theme/tokens";

/**
 * A label over a control of a form. The label stays when the field is filled,
 * which a placeholder does not, and what is wrong with it is said under it.
 */
export function FormField({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  /** One quiet line under the control. */
  hint?: string | null;
  /** What is missing or wrong, in place of the hint. */
  error?: string | null;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.label}>
        {label}
      </Text>
      {children}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

/** The text field of a form. `accessibilityLabel` is its `FormField`'s label. */
export function FormInput({
  style,
  ref,
  ...props
}: TextInputProps & { accessibilityLabel: string; ref?: Ref<TextInput> }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  return (
    <TextInput
      placeholderTextColor={colors.textSubtle}
      ref={ref}
      textAlignVertical={props.multiline ? "top" : "center"}
      {...props}
      style={[styles.input, props.multiline ? styles.inputTall : null, style]}
    />
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    field: { gap: space.xs },
    label: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textMuted, paddingHorizontal: space["2xs"] },
    hint: { ...typography.meta, color: colors.textSubtle, paddingHorizontal: space["2xs"] },
    error: { ...typography.meta, color: colors.toneError, paddingHorizontal: space["2xs"] },
    input: {
      ...typography.body,
      minHeight: 48,
      paddingHorizontal: space.xl,
      paddingVertical: space.lg,
      borderRadius: radius.overlay,
      color: colors.textPrimary,
      ...raisedControl(theme),
    },
    inputTall: { minHeight: 128 },
  });
};

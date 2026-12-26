import { type ReactNode } from "react";
import { StyleSheet, Text } from "react-native";

import { copy } from "../../../src/shared/copy";
import { useThemedStyles } from "../theme/ThemeProvider";
import { space, typography, type Theme } from "../theme/tokens";
import { BottomSheet } from "./BottomSheet";
import { PrimaryButton } from "./PrimaryButton";

/**
 * The one question before something that cannot be taken back: what it is, what
 * is lost and what is kept, and two answers. While `busy` it stays up and says
 * so; when it fails, `error` says why and both answers are still there.
 */
export function ConfirmSheet({
  visible,
  title,
  body,
  confirm,
  busyLabel,
  busy = false,
  error,
  cancel = copy.phone.components.confirmSheet.cancel,
  danger = true,
  children,
  onConfirm,
  onCancel,
  onDismiss,
}: {
  visible: boolean;
  title: string;
  body: string;
  /** The word for doing it: "Delete", never "OK". */
  confirm: string;
  /** What the button says while it is being done. */
  busyLabel?: string;
  busy?: boolean;
  error?: string | null;
  cancel?: string;
  danger?: boolean;
  /** What the question is about, under its words: an address, a list of what goes. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  onDismiss?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <BottomSheet
      onClose={() => {
        if (!busy) onCancel();
      }}
      onDismiss={onDismiss}
      title={title}
      visible={visible}
    >
      <Text style={styles.body}>{body}</Text>
      {children}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <PrimaryButton
        busy={busy}
        label={busy && busyLabel ? busyLabel : confirm}
        onPress={onConfirm}
        variant={danger ? "danger" : "primary"}
      />
      <PrimaryButton disabled={busy} label={cancel} onPress={onCancel} variant="ghost" />
    </BottomSheet>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    body: { ...typography.body, color: colors.textDefault, paddingBottom: space.sm },
    error: { ...typography.body, color: colors.toneError, paddingBottom: space.sm },
  });

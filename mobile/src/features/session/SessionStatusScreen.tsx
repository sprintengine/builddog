import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { DesktopSessionStatus, MobileSession } from "../../api/types";
import { Card } from "../../components/Card";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme, fontWeight } from "../../theme/tokens";
import { copy as appCopy } from "../../../../src/shared/copy";

interface SessionStatusScreenProps {
  session: MobileSession;
  /** Paired desktops in total. More than one means Settings is also a switcher. */
  desktopCount: number;
  onOpenSettings: () => void;
  onStartPairing: () => void;
  /** Goes back in with the pairing as it is, where the chats say how the desktop answers. */
  onRetry: () => void;
  onDisconnect: () => void;
}

const words = appCopy.phone.session.sessionStatusScreen;

/**
 * The gate between a paired-but-unusable desktop and the chats. It names *which*
 * desktop it is and why, because a phone can hold several and only the active
 * one is broken. One that is only out of reach is tried again: pairing again
 * takes a trip to the desktop, and is the last thing to do. One that turned
 * this phone away can only be paired with again.
 */
export function SessionStatusScreen({
  session,
  desktopCount,
  onOpenSettings,
  onStartPairing,
  onRetry,
  onDisconnect,
}: SessionStatusScreenProps) {
  const styles = useThemedStyles(createStyles);
  const footInset = useScreenBottomInset();
  const [removing, setRemoving] = useState(false);
  const handoff = useSheetHandoff();

  const status: DesktopSessionStatus = session.status ?? "online";
  const name = session.desktopName;
  const away = status === "offline" || status === "online";

  return (
    <ScreenFrame ground="setup">
      <View style={[styles.stage, { paddingBottom: footInset + space.xl }]}>
        <Card variant="hero">
          <View accessibilityRole={away ? "text" : "alert"} style={styles.copyBlock}>
            <Text accessibilityRole="header" style={styles.title}>
              {away ? words.cantReach(name) : words.pairAgainWith(name)}
            </Text>
            <Text style={styles.body}>
              {away ? words.checkIt : status === "revoked" ? words.theDesktopRevokedThisPhone : words.sessionExpiredPairAgainTo}
            </Text>
          </View>
          <View style={styles.actions}>
            {away ? <PrimaryButton label={words.tryAgain} onPress={onRetry} /> : null}
            <PrimaryButton label={words.pairAgain} onPress={onStartPairing} variant={away ? "secondary" : "primary"} />
            <PrimaryButton
              label={desktopCount > 1 ? words.switchDesktop : words.settings}
              onPress={onOpenSettings}
              variant="secondary"
            />
            <PrimaryButton label={words.removePairing} onPress={() => setRemoving(true)} variant="ghost" />
          </View>
        </Card>
      </View>
      <ConfirmSheet
        body={words.removeBody}
        confirm={words.remove}
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          handoff.after(onDisconnect);
        }}
        onDismiss={handoff.onDismiss}
        title={words.removeQuestion(name)}
        visible={removing}
      />
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    stage: {
      flex: 1,
      justifyContent: "flex-end",
      padding: space.xl,
    },
    copyBlock: {
      gap: space.xs,
    },
    title: {
      ...typography.title,
      fontWeight: fontWeight.emphasis,
      letterSpacing: -0.3,
      color: colors.textPrimary,
    },
    body: {
      ...typography.body,
      color: colors.textMuted,
    },
    actions: {
      gap: space.md,
      marginTop: space["3xl"],
    },
  });

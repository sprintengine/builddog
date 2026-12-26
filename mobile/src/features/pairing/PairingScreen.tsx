import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { completeTailnetPairing } from "../../api/tailnetControlClient";
import { MobileSession } from "../../api/types";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { FormField, FormInput } from "../../components/FormField";
import { haptics } from "../../components/haptics";
import { readClipboard } from "../../components/clipboard";
import { useToast } from "../../components/Toast";
import { PairingScanner } from "./PairingScanner";
import { Card } from "../../components/Card";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { space, type Theme, typography } from "../../theme/tokens";
import { createMobileSessionFromTailnetPairing } from "./pairingSession";
import { pairingLinkProblem, parsePairingPayload, type TailnetPairingPayload } from "./pairingPayload";
import { copy as appCopy } from "../../../../src/shared/copy";

interface PairingScreenProps {
  onCancel: () => void;
  onConnected: (session: MobileSession) => void | Promise<void>;
  /**
   * A pairing link the desktop minted, delivered by the OS rather than typed.
   * Seeds the field and nothing else: the link still has to be confirmed, and
   * if it is malformed this field's own error copy says so.
   *
   * Keyed by `sequence`, not by the URL — the same link tapped twice is two
   * deliveries and must seed the field both times.
   */
  initialPairingLink?: { url: string; sequence: number } | null;
}

/**
 * Pairs this phone with a desktop over the tailnet — the only way it pairs.
 *
 * Possession is the credential: the one-time code in Studio's link proves you
 * stood at the desktop, so there is no account and no server in between. The
 * phone then talks to that desktop's gateway directly, over WireGuard.
 */
export function PairingScreen({ onCancel, onConnected, initialPairingLink }: PairingScreenProps) {
  const styles = useThemedStyles(createStyles);

  const [pairingInput, setPairingInput] = useState(initialPairingLink?.url ?? "");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPairing, setIsPairing] = useState(false);
  const [scanning, setScanning] = useState(false);
  // What the sheet asks about. It shows the endpoint only, never the pairing
  // token, which is a spendable secret.
  const [pendingConfirmation, setPendingConfirmation] = useState<TailnetPairingPayload | null>(null);
  // A link can arrive while this screen is already mounted (the route is
  // navigated to, not remounted), so the seed cannot live in `useState` alone.
  // Depends on the delivery, not the URL: re-tapping the same link re-seeds a
  // field the user has since cleared.
  const toast = useToast();
  const paste = async () => {
    const link = (await readClipboard()).trim();
    if (!link) setErrorMessage(appCopy.phone.pairing.pairingScreen.nothingToPaste);
    else {
      setErrorMessage(null);
      setPairingInput(link);
    }
  };
  const deliveredSequence = initialPairingLink?.sequence ?? null;
  const deliveredUrl = initialPairingLink?.url ?? null;
  useEffect(() => {
    if (deliveredSequence === null || !deliveredUrl) {
      return;
    }
    setPairingInput(deliveredUrl);
    setErrorMessage(null);
    // `deliveredUrl` is read, not depended on: the sequence is the identity, and
    // adding the URL here would be a second trigger for the same event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveredSequence]);

  const parsed = parsePairingPayload(pairingInput);
  const visibleErrorMessage = errorMessage ?? pairingLinkProblem(pairingInput);

  // No account token here: tailnet pairing is possession-based (the code
  // proves you stood at the desktop). The sheet stays up until it is done, so
  // that a refusal is read beside the desktop it came from.
  const submitTailnetPairing = async (tailnet: TailnetPairingPayload) => {
    setIsPairing(true);
    setErrorMessage(null);
    const pairedAt = new Date().toISOString();
    const pairResult = await completeTailnetPairing({
      baseUrl: tailnet.baseUrl,
      pairingToken: tailnet.pairingToken,
      deviceName: defaultDeviceName,
    });
    setIsPairing(false);

    if (!pairResult.ok || !pairResult.data) {
      haptics.error();
      setErrorMessage(pairResult.message ?? appCopy.phone.pairing.pairingScreen.theDesktopRefusedTheTailnet);
      return;
    }
    const session = createMobileSessionFromTailnetPairing({ tailnet, completion: pairResult.data, pairedAt });
    haptics.success();
    toast.show(appCopy.phone.pairing.pairingScreen.pairedWith(session.desktopName), "success");
    setPendingConfirmation(null);
    await onConnected(session);
  };

  // Every pair goes through the confirmation, a scanned link too: naming the
  // host you are about to hand control of your desktop traffic to is the right
  // first-run moment, and any app or web page can fire a link at the phone.
  const askToPair = (link: string) => {
    const read = parsePairingPayload(link);
    if (!read.ok) {
      setErrorMessage(read.message);
      return;
    }
    setErrorMessage(null);
    setPendingConfirmation(read.tailnet);
  };

  if (scanning) {
    return (
      <PairingScanner
        onCancel={() => setScanning(false)}
        onScanned={(value) => {
          // Closes the camera and asks: it does NOT pair. The scanned string
          // goes through the same parse and the same confirmation sheet a
          // pasted one does; a camera is a faster keyboard, not a shortcut
          // past the confirmation.
          haptics.success();
          setScanning(false);
          setPairingInput(value);
          askToPair(value);
        }}
      />
    );
  }

  return (
    <View style={styles.root}>
      {/* A task, not a brand moment: one title, one line of where the link
          comes from, and the link, all on one card over the painting. */}
      <Card variant="hero">
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{appCopy.phone.pairing.pairingScreen.pairThisPhone}</Text>
          <Text style={styles.subtitle}>{appCopy.phone.pairing.pairingScreen.scanTheSquareInStudio}</Text>
        </View>

        <FormField
          label={appCopy.phone.pairing.pairingScreen.orPasteTheLink}
          error={pendingConfirmation ? null : visibleErrorMessage}
        >
          <View style={styles.linkRow}>
            <FormInput
              accessibilityLabel={appCopy.phone.pairing.pairingScreen.pairingLink}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              maxLength={4096}
              onChangeText={(value) => {
                setPairingInput(value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder={appCopy.phone.pairing.pairingScreen.builddogTailnetPair}
              style={[styles.pairingInput, pairingInput ? styles.pairingLink : null]}
              value={pairingInput}
            />
            {/* Beside a wrong link too, where it puts the copied one in its place. */}
            {parsed.ok ? null : (
              <PrimaryButton label={appCopy.phone.pairing.pairingScreen.paste} onPress={() => void paste()} variant="secondary" />
            )}
          </View>
        </FormField>

        <View style={styles.actions}>
          {/* The camera leads: the desktop is usually in front of you. Once a
              link is in the field, pairing with it does. */}
          {parsed.ok ? (
            <PrimaryButton label={appCopy.phone.pairing.pairingScreen.pairPhone} onPress={() => askToPair(pairingInput)} />
          ) : null}
          <PrimaryButton
            label={appCopy.phone.pairing.pairingScreen.scanStudioSCode}
            onPress={() => {
              setErrorMessage(null);
              setScanning(true);
            }}
            variant={parsed.ok ? "secondary" : "primary"}
          />
          <PrimaryButton label={appCopy.phone.pairing.pairingScreen.cancel} onPress={onCancel} variant="ghost" />
        </View>
      </Card>

      {/* A trust decision is a modal decision: the shared sheet contains focus
          and takes over the screen until the user answers. */}
      <ConfirmSheet
        body={appCopy.phone.pairing.pairingScreen.pairsDirectlyWithADesktop}
        busy={isPairing}
        busyLabel={appCopy.phone.pairing.pairingScreen.pairing}
        confirm={appCopy.phone.pairing.pairingScreen.pairPhone}
        danger={false}
        error={pendingConfirmation ? errorMessage : null}
        onCancel={() => {
          setPendingConfirmation(null);
          setErrorMessage(null);
        }}
        onConfirm={() => {
          if (pendingConfirmation) void submitTailnetPairing(pendingConfirmation);
        }}
        title={appCopy.phone.pairing.pairingScreen.pairOverYourTailnet}
        visible={pendingConfirmation !== null}
      >
        <Text accessibilityLabel={appCopy.phone.pairing.pairingScreen.tailnetEndpoint} style={styles.confirmOrigin}>
          {pendingConfirmation?.endpoint}
        </Text>
      </ConfirmSheet>
    </View>
  );
}

const defaultDeviceName = appCopy.phone.pairing.pairingScreen.defaultDeviceName(Platform.OS);

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
      padding: space.xl,
    },
    header: {
      gap: space.xs,
      marginBottom: space.xl,
    },
    title: {
      ...typography.title,
      fontSize: 28,
      lineHeight: 34,
      letterSpacing: -0.6,
      color: colors.textPrimary,
    },
    subtitle: {
      ...typography.body,
      color: colors.textMuted,
    },
    actions: {
      gap: space.md,
      marginTop: space.xl,
    },
    linkRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
    pairingInput: { flex: 1, minWidth: 0 },
    // Mono so a pasted link reads as the machine string it is.
    pairingLink: { fontFamily: monoFontFamily },
    confirmOrigin: {
      ...typography.meta,
      color: colors.textPrimary,
      fontFamily: monoFontFamily,
      paddingVertical: space["2xs"],
    },
  });
};

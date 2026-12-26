import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { describePairingGrant } from "../../api/pairingGrant";
import type { MobileSession } from "../../api/types";
import { Card, StatusDot } from "../../components/Card";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { ChevronIcon, iconSize, PencilIcon } from "../../components/glyphs";
import { SettingsGroupLabel } from "../../components/SettingsRow";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { formatTimestamp } from "../../components/formatTimestamp";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { CantReach } from "../../components/StateBlock";
import { STUDIO_PROTOCOL_VERSION } from "../../../../packages/studio-protocol/src/public";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { space, typography, type Theme, fontWeight } from "../../theme/tokens";
import { desktopStatus, desktopStatusDotTone, sessionDisplayStatus } from "../fleet/fleetLogic";
import { DesktopAgentSetup } from "./DesktopAgentSetup";
import { DesktopBrowserTabs } from "./DesktopBrowserTabs";
import { DesktopHomeMachine } from "./DesktopHomeMachine";
import { copy } from "../../../../src/shared/copy";

/**
 * One paired desktop: the diagnostics, and the controls that end the pairing.
 *
 * How it stands and what can be done come first; the address, the version and
 * the grant, which only a bug report needs, wait behind Details for support.
 * Removing it asks first: getting back needs a new code from the desktop.
 */
export function DesktopDetailScreen({
  session,
  isActive,
  onBack,
  onStartPairing,
  onRemove,
  onSelect,
  onRename,
  onRetry,
  retrying,
}: {
  session: MobileSession | null;
  isActive: boolean;
  onBack: () => void;
  onStartPairing: () => void;
  /**
   * Removes it from this phone. The desktop takes no revoke from a phone: its
   * own Settings ends the pairing there.
   */
  onRemove: () => void;
  onSelect: () => void;
  /** Renames it on this phone only; nothing is sent to the desktop. */
  onRename: (name: string) => void;
  /** Asks the desktops again whether they answer. */
  onRetry: () => void;
  retrying: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const words = copy.phone.settings.desktopDetailScreen;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const handoff = useSheetHandoff();

  if (!session) {
    return (
      <ScreenFrame backLabel={copy.phone.settings.desktopDetailScreen.backToDesktops} onBack={onBack} title={copy.phone.settings.desktopDetailScreen.desktop}>
        <ScrollView contentContainerStyle={contentStyle}>
          <Card>
            <Text style={styles.notice}>{copy.phone.settings.desktopDetailScreen.thisDesktopIsNoLonger}</Text>
          </Card>
        </ScrollView>
      </ScreenFrame>
    );
  }

  const status = desktopStatus(session);
  const isRevoked = sessionDisplayStatus(session) === "revoked";
  const needsPairing = isRevoked || sessionDisplayStatus(session) === "stale";

  return (
    <ScreenFrame
      backLabel={copy.phone.settings.desktopDetailScreen.backToDesktops}
      onBack={onBack}
      subtitle={
        <View style={styles.statusLine}>
          <StatusDot tone={desktopStatusDotTone(status)} />
          <Text style={styles.statusText}>
            {status.words}{copy.phone.settings.desktopDetailScreen.tailnet}</Text>
        </View>
      }
      title={session.desktopName}
    >
      <ScrollView contentContainerStyle={contentStyle}>
        {needsPairing ? (
          <Card>
            <View style={styles.again}>
              <Text accessibilityRole="alert" style={styles.againText}>
                {isRevoked ? words.removedThisPhone(session.desktopName) : words.sessionEnded(session.desktopName)}
              </Text>
              <PrimaryButton label={words.pairAgain} onPress={onStartPairing} />
            </View>
          </Card>
        ) : null}
        {sessionDisplayStatus(session) === "offline" ? (
          <CantReach names={[session.desktopName]} onRetry={onRetry} retrying={retrying} />
        ) : null}
        <Card variant="list">
          <NameField name={session.desktopName} onRename={onRename} />
          <Field label={words.lastSeen} value={formatTimestamp(session.lastSeenAt ?? session.pairedAt)} />
        </Card>
        {!isActive && !needsPairing ? (
          <PrimaryButton label={words.useThisDesktop} onPress={onSelect} variant="secondary" />
        ) : null}

        {!needsPairing ? <DesktopAgentSetup session={session} /> : null}
        {!needsPairing ? <DesktopHomeMachine session={session} /> : null}
        {!needsPairing ? <DesktopBrowserTabs session={session} /> : null}

        <SettingsGroupLabel>{words.support}</SettingsGroupLabel>
        <Card variant="list">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            onPress={() => setDetailsOpen((open) => !open)}
            style={({ pressed }) => [styles.disclosure, pressed ? styles.pressed : null]}
          >
            <Text style={styles.disclosureText}>{words.detailsForSupport}</Text>
            <ChevronIcon direction={detailsOpen ? "up" : "down"} size={iconSize.sm} tone="textSubtle" />
          </Pressable>
          {detailsOpen ? (
            <>
              <Field label={words.endpoint} mono value={session.baseUrl} />
              <Field label={words.protocol} value={words.protocolVersionAndScopes(STUDIO_PROTOCOL_VERSION, describePairingGrant(session))} />
              <Field label={words.storage} value={words.encryptedOnThisDevice} />
            </>
          ) : null}
        </Card>

        <View style={styles.actions}>
          <PrimaryButton label={words.removeThisDesktop} onPress={() => setRemoving(true)} variant="danger" />
        </View>
      </ScrollView>
      <ConfirmSheet
        body={words.removesThisDesktopFromThis}
        confirm={words.remove}
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          handoff.after(onRemove);
        }}
        onDismiss={handoff.onDismiss}
        title={words.removeQuestion(session.desktopName)}
        visible={removing}
      />
    </ScreenFrame>
  );
}

/** The desktop's name, saved when the field is left, or when the screen is: Back takes a tap with the keyboard still up. */
function NameField({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  // Owned by the field while it is being edited, so a poll landing mid-type
  // cannot yank the caret.
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    const next = (draft ?? "").trim();
    // An empty field is not a rename to nothing: it falls back to the name the
    // pairing minted, so a desktop can never end up nameless.
    if (next && next !== name) onRename(next);
  };
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
  return (
    <View style={styles.nameField}>
      <Text style={styles.fieldLabel}>{copy.phone.settings.desktopDetailScreen.name}</Text>
      <View style={styles.nameLine}>
      <TextInput
        accessibilityHint={copy.phone.settings.desktopDetailScreen.yourDevicesShowThisName}
        accessibilityLabel={copy.phone.settings.desktopDetailScreen.desktopName}
        autoCapitalize="words"
        autoCorrect={false}
        onBlur={() => {
          save();
          setDraft(null);
        }}
        onChangeText={setDraft}
        placeholder={name}
        placeholderTextColor={colors.textSubtle}
        returnKeyType="done"
        style={styles.nameInput}
        value={draft ?? name}
      />
      <PencilIcon size={iconSize.sm} tone="textSubtle" />
      </View>
    </View>
  );
}

function Field({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text numberOfLines={2} style={[styles.fieldValue, mono ? styles.fieldMono : null]}>
        {value}
      </Text>
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    statusLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
    },
    statusText: {
      ...typography.meta,
      color: colors.textMuted,
    },
    field: {
      gap: space["3xs"],
      paddingHorizontal: space.xl,
      paddingVertical: space.lg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
    },
    nameField: {
      gap: space["3xs"],
      paddingHorizontal: space.xl,
      paddingVertical: space.lg,
    },
    nameLine: { flexDirection: "row", alignItems: "center", gap: space.md },
    again: { gap: space.lg },
    againText: { ...typography.body, color: colors.textDefault },
    disclosure: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 56,
      paddingHorizontal: space.xl,
    },
    disclosureText: { ...typography.body, color: colors.textPrimary },
    pressed: { backgroundColor: colors.bgHover },
    nameInput: {
      flex: 1,
      minWidth: 0,
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
      // Android's own vertical padding would make this row taller than the
      // read-only fields under it.
      paddingVertical: 0,
    },
    fieldLabel: {
      ...typography.meta,
      color: colors.textMuted,
    },
    fieldValue: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
    },
    fieldMono: {
      ...typography.meta,
      fontFamily: monoFontFamily,
      fontWeight: fontWeight.medium,
    },
    actions: {
      gap: space.md,
      paddingTop: space.lg,
    },
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
      textAlign: "center",
    },
  });

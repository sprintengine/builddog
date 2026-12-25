import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { describePairingGrant } from "../../api/pairingGrant";
import { describeTransport } from "../../api/tailnetTransport";
import type { MobileSession } from "../../api/types";
import { Card, StatusDot } from "../../components/Card";
import { formatTimestamp } from "../../components/formatTimestamp";
import { iconSize, RemoteMachineGlyph } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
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
 * This is where the old Settings root's first screen went. It is the same
 * information — endpoint, this phone's device id, last seen, protocol, scopes
 * — and the same three destructive actions; what changed is that they now sit
 * under the desktop they describe instead of greeting everyone who opens
 * Settings.
 */
export function DesktopDetailScreen({
  session,
  isActive,
  onBack,
  onStartPairing,
  onForget,
  onSelect,
  onRename,
}: {
  session: MobileSession | null;
  isActive: boolean;
  onBack: () => void;
  onStartPairing: () => void;
  /**
   * Removes it from this phone. The desktop takes no revoke from a phone: its
   * own Settings ends the pairing there.
   */
  onForget: () => void;
  onSelect: () => void;
  /** Renames it on this phone only; nothing is sent to the desktop. */
  onRename: (name: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();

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
      trailing={<RemoteMachineGlyph size={iconSize.md} tone="textPrimary" />}
    >
      <ScrollView contentContainerStyle={contentStyle}>
        <Card variant="list">
          <NameField name={session.desktopName} onRename={onRename} />
          <Field label={copy.phone.settings.desktopDetailScreen.endpoint} mono value={session.baseUrl} />
          <Field label={copy.phone.settings.desktopDetailScreen.thisPhone} mono value={session.deviceId} />
          <Field label={copy.phone.settings.desktopDetailScreen.lastSeen} value={formatTimestamp(session.lastSeenAt ?? session.pairedAt)} />
          <Field label={copy.phone.settings.desktopDetailScreen.protocol} value={copy.phone.settings.desktopDetailScreen.protocolVersionAndScopes(STUDIO_PROTOCOL_VERSION, describePairingGrant(session))} />
          <Field label={copy.phone.settings.desktopDetailScreen.transport} value={describeTransport(session)} />
          <Field label={copy.phone.settings.desktopDetailScreen.storage} value={copy.phone.settings.desktopDetailScreen.encryptedOnThisDevice} />
        </Card>

        {!isRevoked ? <DesktopAgentSetup session={session} /> : null}
        {!isRevoked ? <DesktopHomeMachine session={session} /> : null}
        {!isRevoked ? <DesktopBrowserTabs session={session} /> : null}

        <View style={styles.actions}>
          {!isActive && !isRevoked ? (
            <PrimaryButton label={copy.phone.settings.desktopDetailScreen.useThisDesktop} onPress={onSelect} variant="secondary" />
          ) : null}
          <PrimaryButton label={copy.phone.settings.desktopDetailScreen.pairAnotherDesktop} onPress={onStartPairing} variant="secondary" />
          <PrimaryButton label={copy.phone.settings.desktopDetailScreen.forgetThisDesktop} onPress={onForget} variant="danger" />
        </View>
        <Text style={styles.foot}>{copy.phone.settings.desktopDetailScreen.removesThisDesktopFromThis}</Text>
      </ScrollView>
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
    nameInput: {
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
    foot: {
      ...typography.meta,
      color: colors.textSubtle,
      textAlign: "center",
      paddingTop: space.sm,
    },
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
      textAlign: "center",
    },
  });

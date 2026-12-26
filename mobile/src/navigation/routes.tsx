import { useCallback, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PairingScreen } from "../features/pairing/PairingScreen";
import { WelcomeScreen } from "../features/pairing/WelcomeScreen";
import { ChatGroupingScreen } from "../features/settings/ChatGroupingScreen";
import { DesktopDetailScreen } from "../features/settings/DesktopDetailScreen";
import { DesktopsScreen } from "../features/settings/DesktopsScreen";
import { SettingsScreen } from "../features/settings/SettingsScreen";
import { useThemedStyles } from "../theme/ThemeProvider";
import type { Theme } from "../theme/tokens";
import { useChats } from "../features/conversations/ChatsContext";
import { readWebTargets } from "../features/web/webTargetsLogic";
import { useDesktopDoors, type DesktopDoor } from "../features/doors/useDesktopDoors";
import type { MobileSession } from "../api/types";
import { usePairingLink } from "./PairingLinkContext";
import { KeyboardRoom, useFootInset } from "../components/KeyboardRoom";
import { Painting } from "../components/Painting";
import { useSessionData, useSnapshot } from "./SessionDataProvider";

/**
 * The gate screens stand on the setup painting, which fills the window behind
 * both system bars. They have no header, so they take the safe-area insets as
 * padding rather than letting a header carry the top one.
 */
function Bleed({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const footInset = useFootInset();
  return (
    <View style={styles.bleed}>
      <Painting kind="setup" />
      <KeyboardRoom style={styles.inset}>
        <View style={[styles.inset, { paddingTop: insets.top, paddingBottom: footInset }]}>{children}</View>
      </KeyboardRoom>
    </View>
  );
}

export function WelcomeRoute({ onStartPairing }: { onStartPairing: () => void }) {
  return (
    <Bleed>
      <WelcomeScreen onStartPairing={onStartPairing} />
    </Bleed>
  );
}

/**
 * Pairing over the tailnet needs no account, so this route is always the
 * pairing screen — whichever stack mounted it.
 */
export function PairingRoute() {
  const { connectSession } = useSessionData();
  const navigation = useNavigation();
  const { pendingPairingLink, clearPendingPairingLink } = usePairingLink();

  // The link is released when this screen is done with it, not when it mounts.
  // A cold start resolves the stored sessions a few frames in, which flips the
  // root from gate to tabs and unmounts whichever stack the link was delivered
  // into; holding it in context until then lets `RootNavigator` re-deliver it to
  // the stack that survived instead of losing it in the swap.
  const releasePairingLink = () => {
    if (pendingPairingLink) {
      clearPendingPairingLink();
    }
  };

  const goBack = () => {
    releasePairingLink();
    if (navigation.canGoBack()) {
      navigation.goBack();
    }
  };

  return (
    <Bleed>
      <PairingScreen
        initialPairingLink={pendingPairingLink}
        onCancel={goBack}
        onConnected={(session) => {
          connectSession(session);
          goBack();
        }}
      />
    </Bleed>
  );
}

const NO_SESSIONS: MobileSession[] = [];

/**
 * Settings is mounted in two places — the chat list's top bar and the offline
 * gate — so the wiring lives here once. `onBack` is passed only where a stack
 * can pop.
 */
export function SettingsRoute({
  onBack,
  onOpenDesktops,
  onOpenAppearance,
  onOpenChatGrouping,
  onOpenWeb,
  onOpenScheduled,
  onOpenDoor,
}: {
  onBack?: () => void;
  onOpenDesktops: () => void;
  onOpenAppearance: () => void;
  onOpenChatGrouping: () => void;
  onOpenWeb?: () => void;
  onOpenScheduled?: () => void;
  onOpenDoor?: (entry: DesktopDoor) => void;
}) {
  // The web count is read from the snapshot, so it is read while this is open.
  const { sessions, snapshot, isFleetRefreshing, refreshFleet } = useSnapshot();
  const { chatGrouping, chatRowStyle, followUpBehavior, setFollowUpBehavior } = useChats();
  // The doors are read only where the stack can open one.
  const { sharedPlaces } = useSessionData();
  const doors = useDesktopDoors(onOpenDoor ? sessions : NO_SESSIONS, sharedPlaces);

  // Fleet summaries are one gateway read per online desktop, so they are fetched
  // when this screen comes into view rather than kept warm behind the tabs.
  useFocusEffect(
    useCallback(() => {
      refreshFleet();
    }, [refreshFleet]),
  );

  return (
    <SettingsScreen
      chatGrouping={chatGrouping}
      chatRowStyle={chatRowStyle}
      isFleetRefreshing={isFleetRefreshing}
      onSteerFollowUpsChange={(enabled) => setFollowUpBehavior(enabled ? "steer" : "queue")}
      onBack={onBack}
      onOpenAppearance={onOpenAppearance}
      onOpenChatGrouping={onOpenChatGrouping}
      onOpenDesktops={onOpenDesktops}
      onOpenWeb={onOpenWeb}
      onOpenScheduled={onOpenScheduled}
      doors={doors}
      onOpenDoor={onOpenDoor}
      onRefreshFleet={refreshFleet}
      sessions={sessions}
      steerFollowUps={followUpBehavior === "steer"}
      webTargetCount={readWebTargets(snapshot).length}
    />
  );
}

/** Settings → Desktops, and one of them by its id, in both stacks Settings is mounted in. */
export function DesktopRoute({
  deviceId,
  onBack,
  onOpenDesktop,
  onStartPairing,
}: {
  /** Empty for the list of every paired desktop. */
  deviceId: string;
  onBack: () => void;
  onOpenDesktop: (deviceId: string) => void;
  onStartPairing: () => void;
}) {
  const {
    sessions,
    activeDeviceId,
    isFleetRefreshing,
    refreshFleet,
    sharedPlaces,
    forgetPlace,
    selectSession,
    removeSession,
    renameSession,
  } = useSessionData();
  if (deviceId)
    return (
      <DesktopDetailScreen
        isActive={deviceId === activeDeviceId}
        onBack={onBack}
        onRemove={() => {
          removeSession(deviceId);
          onBack();
        }}
        onRename={(name) => renameSession(deviceId, name)}
        onRetry={refreshFleet}
        onSelect={() => selectSession(deviceId)}
        onStartPairing={onStartPairing}
        retrying={isFleetRefreshing}
        session={sessions.find((candidate) => candidate.deviceId === deviceId) ?? null}
      />
    );
  return (
    <DesktopsScreen
      activeDeviceId={activeDeviceId}
      isFleetRefreshing={isFleetRefreshing}
      onBack={onBack}
      onForgetPlace={forgetPlace}
      onOpenDesktop={onOpenDesktop}
      onRefreshFleet={refreshFleet}
      onStartPairing={onStartPairing}
      sessions={sessions}
      sharedPlaces={sharedPlaces}
    />
  );
}

/** Settings → Chat list, in both stacks Settings is mounted in. */
export function ChatGroupingRoute({ onBack }: { onBack: () => void }) {
  const { chatGrouping, setChatGrouping, chatRowStyle, setChatRowStyle, chatLineDetail, setChatLineDetail } = useChats();
  return (
    <ChatGroupingScreen
      grouping={chatGrouping}
      lineDetail={chatLineDetail}
      onBack={onBack}
      onChange={setChatGrouping}
      onLineDetailChange={setChatLineDetail}
      onRowStyleChange={setChatRowStyle}
      rowStyle={chatRowStyle}
    />
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    bleed: {
      flex: 1,
      backgroundColor: colors.bgApp,
    },
    inset: {
      flex: 1,
    },
  });

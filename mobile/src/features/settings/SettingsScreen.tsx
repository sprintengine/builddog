import { ScrollView, StyleSheet, Text } from "react-native";

// The version that the foot of Settings shows, where the app cannot ask the phone which build is installed.
import appConfig from "../../../app.json";

import { MobileSession } from "../../api/types";
import {
  AppearanceIcon,
  BoltIcon,
  FolderGlyph,
  iconSize,
  BrowserGlyph,
  RemoteMachineGlyph,
  ScheduleIcon,
} from "../../components/glyphs";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { SettingsCard, SettingsGroupLabel, SettingsNote, SettingsRow } from "../../components/SettingsRow";
import { Toggle } from "../../components/Toggle";
import { themePreferenceLabel, useThemePreference, useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { DictationChoice } from "../dictation/DictationChoice";
import { DoorIcon } from "../doors/DoorIcon";
import { doorEntryTitle } from "../doors/machineDoors";
import type { DesktopDoor } from "../doors/useDesktopDoors";
import { apkUpdater } from "../updates/apkNative";
import { CHAT_GROUPING_LABEL, type ChatGrouping, type ChatRowStyle } from "../conversations/chatGrouping";
import { copy as appCopy } from "../../../../src/shared/copy";

interface SettingsScreenProps {
  sessions: MobileSession[];
  isFleetRefreshing: boolean;
  onRefreshFleet: () => void;
  /** Present only when Settings is pushed onto the offline gate stack. */
  onBack?: () => void;
  onOpenDesktops: () => void;
  onOpenAppearance: () => void;
  onOpenChatGrouping: () => void;
  /** Absent in the signed-out gate stack, which has no snapshot and no Web screen. */
  onOpenWeb?: () => void;
  webTargetCount?: number;
  /** The scheduled agents on the paired desktops. Absent where the stack has no screen for them. */
  onOpenScheduled?: () => void;
  /** The doors of the paired desktops' extensions, each opening full screen. Absent where the stack has no screen for them. */
  doors?: DesktopDoor[];
  onOpenDoor?: (entry: DesktopDoor) => void;
  /** How Home lists its chats: newest first, under their projects, by date or by connection. */
  chatGrouping: ChatGrouping;
  /** Whether each chat on Home takes two lines or one. */
  chatRowStyle: ChatRowStyle;
  /** A message sent while an agent works goes into its turn now, rather than waiting for it to end. */
  steerFollowUps: boolean;
  onSteerFollowUpsChange: (enabled: boolean) => void;
}

/**
 * A handful of rows.
 *
 * Owner: *"Our settings page is not very good. It looks like AI slop."* What
 * this replaced opened on diagnostics — endpoint, device id, protocol, storage,
 * last seen — and then three buttons per desktop. Every one of those still
 * exists; each moved one level down, under the desktop it describes, which is
 * where a person looking for it will look.
 *
 * There is no account row: the phone pairs with desktops over the tailnet and
 * signs in to nothing, so there is no identity to show and nothing to sign out
 * of.
 *
 * Grey group labels over raised cards; in them a glyph on a tile, a title, and a value or a toggle. One
 * explainer, under the one row that needs one.
 */
export function SettingsScreen({
  sessions,
  isFleetRefreshing,
  onRefreshFleet,
  onBack,
  onOpenDesktops,
  onOpenAppearance,
  onOpenChatGrouping,
  onOpenWeb,
  webTargetCount,
  onOpenScheduled,
  doors = [],
  onOpenDoor,
  chatGrouping,
  chatRowStyle,
  steerFollowUps,
  onSteerFollowUpsChange,
}: SettingsScreenProps) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle(space.sm);
  const refreshControl = useRefreshControl(onRefreshFleet, isFleetRefreshing);
  const { preference, resolvedTheme } = useThemePreference();
  // A desktop that turned this phone away waits for the person: said here, not two screens in.
  const needPairing = sessions.filter((session) => session.status === "revoked" || session.status === "stale").length;
  const chatList =
    chatRowStyle === "line"
      ? appCopy.phone.settings.settingsScreen.groupingOnOneLine(CHAT_GROUPING_LABEL[chatGrouping])
      : CHAT_GROUPING_LABEL[chatGrouping];

  return (
    <ScreenFrame backLabel={appCopy.phone.settings.settingsScreen.back} onBack={onBack} title={appCopy.phone.settings.settingsScreen.settings}>
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        <SettingsGroupLabel>{appCopy.phone.settings.settingsScreen.desktops}</SettingsGroupLabel>
        <SettingsCard>
          <SettingsRow
            accessibilityHint={appCopy.phone.settings.settingsScreen.endpointsThisPhoneSId}
            chevron
            icon={<RemoteMachineGlyph size={iconSize.md} />}
            onPress={onOpenDesktops}
            title={appCopy.phone.settings.settingsScreen.pairedDesktops}
            {...(needPairing
              ? {
                  value: appCopy.phone.settings.settingsScreen.needsPairing(needPairing, sessions.length),
                  valueTone: "warn" as const,
                }
              : { value: String(sessions.length) })}
          />
          {onOpenWeb ? (
            <SettingsRow
              accessibilityHint={appCopy.phone.settings.settingsScreen.devServersADesktopPublishes}
              chevron
              icon={<BrowserGlyph size={iconSize.md} />}
              onPress={onOpenWeb}
              title={appCopy.phone.settings.settingsScreen.web}
              value={String(webTargetCount ?? 0)}
            />
          ) : null}
          {onOpenScheduled ? (
            <SettingsRow
              accessibilityHint={appCopy.phone.settings.settingsScreen.agentsDesktopsRunOnA}
              chevron
              icon={<ScheduleIcon size={iconSize.md} />}
              onPress={onOpenScheduled}
              title={appCopy.phone.settings.settingsScreen.scheduledAgents}
            />
          ) : null}
          {onOpenDoor
            ? doors.map((entry) => (
                <SettingsRow
                  chevron
                  // The glyph is read from the first origin that has the door.
                  icon={entry.origins[0] ? <DoorIcon door={entry.door} origin={entry.origins[0]} size={iconSize.md} /> : undefined}
                  key={entry.key}
                  onPress={() => onOpenDoor(entry)}
                  // A merged door has its own title. A frame door of one of the desktop's machines is named for it: "Tasks on Ubuntu".
                  title={doorEntryTitle(entry)}
                  // With more than one desktop, a door that is not merged says whose it is.
                  value={!entry.merged && sessions.length > 1 ? entry.origins[0]?.session.desktopName : undefined}
                />
              ))
            : null}
        </SettingsCard>

        <SettingsGroupLabel>{appCopy.phone.settings.settingsScreen.general}</SettingsGroupLabel>
        <SettingsCard>
          <SettingsRow
            chevron
            icon={<AppearanceIcon size={iconSize.md} />}
            onPress={onOpenAppearance}
            title={appCopy.phone.settings.settingsScreen.appearance}
            value={preference === "system" ? themePreferenceLabel.system : themePreferenceLabel[resolvedTheme.name]}
          />
          <SettingsRow
            accessibilityHint={appCopy.phone.settings.settingsScreen.newestFirstByProjectOr}
            accessibilityLabel={appCopy.phone.settings.settingsScreen.chatList(chatList)}
            chevron
            icon={<FolderGlyph size={iconSize.md} />}
            onPress={onOpenChatGrouping}
            title={appCopy.phone.settings.settingsScreen.chatList2}
            value={chatList}
          />
          <SettingsRow
            control={
              <Toggle label={appCopy.phone.settings.settingsScreen.steerWhileAnAgentWorks} onValueChange={onSteerFollowUpsChange} value={steerFollowUps} />
            }
            icon={<BoltIcon size={iconSize.md} />}
            title={appCopy.phone.settings.settingsScreen.steerWhileAnAgentWorks}
          />
        </SettingsCard>
        <SettingsNote>
          {steerFollowUps
            ? appCopy.phone.settings.settingsScreen.steerOn
            : appCopy.phone.settings.settingsScreen.steerOff}
        </SettingsNote>
        <DictationChoice desktops={sessions} />

        <Text style={styles.version}>{versionLine()}</Text>
      </ScrollView>
    </ScreenFrame>
  );
}

/** "BuildDog 1.4.2 (218)": the two numbers a bug report needs. A published Android build is numbered as it is made, not in the manifest. */
function versionLine(): string {
  const installed = apkUpdater?.installedApp();
  return appCopy.phone.settings.settingsScreen.buildDog(
    installed?.versionName ?? appConfig.expo.version,
    installed ? String(installed.versionCode) : null,
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    version: {
      ...typography.meta,
      color: colors.textSubtle,
      textAlign: "center",
      paddingTop: space["4xl"],
    },
  });

import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { iconSize } from "../../components/glyphs";
import { Popout } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonRows } from "../../components/Skeleton";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { desktopStatus } from "../fleet/fleetLogic";
import { DesktopGlyph } from "./ChatMarkViews";
import type { useChats } from "./ChatsContext";
import { copy } from "../../../../src/shared/copy";

const WIDTH = 240;
const words = copy.phone.conversations.newChatScreen;

type Desktop = ReturnType<typeof useChats>["desktops"][number];

type DesktopRowsProps = {
  desktops: readonly Desktop[];
  /** The desktop that New is on. */
  chosen: string;
  /** What New looks for on another desktop. */
  projectName: string;
  /** Moves New there, or answers with why it cannot. */
  onChoose: (desktop: Desktop) => Promise<string | null>;
  onClose: () => void;
};

/**
 * The desktops that New may run on, with the one it is on ticked. Another one
 * is asked for the same project first, and what it answers is said here.
 */
export function DesktopRows({ desktops, chosen, projectName, onChoose, onClose }: DesktopRowsProps) {
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const [finding, setFinding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const choose = async (desktop: Desktop) => {
    setRefusal(null);
    setFinding(true);
    const refused = await onChoose(desktop).catch(() => words.didnTAnswerIsTailscale(desktop.name));
    setFinding(false);
    if (refused) setRefusal(refused);
    else onClose();
  };
  return (
    <View>
      {desktops.map((desktop) => {
        const paired = sessions.find((entry) => entry.deviceId === desktop.deviceId);
        const status = paired ? desktopStatus(paired) : null;
        return (
          <SheetOption
            disabled={finding}
            icon={<DesktopGlyph desktop={desktop} size={iconSize.sm} />}
            key={desktop.deviceId}
            label={desktop.name}
            onPress={() => void choose(desktop)}
            selected={desktop.deviceId === chosen}
            sub={status && status.kind !== "ready" ? status.words : undefined}
          />
        );
      })}
      {finding ? (
        <View style={styles.finding}>
          <SkeletonRows count={1} label={words.lookingFor(projectName)} />
        </View>
      ) : null}
      {refusal ? (
        <Text accessibilityRole="alert" style={styles.refusal}>
          {refusal}
        </Text>
      ) : null}
    </View>
  );
}

/** The same rows over the desktop's own pill. */
export function DesktopPopout({ anchor, ...rows }: DesktopRowsProps & Pick<Parameters<typeof Popout>[0], "anchor">) {
  return (
    <Popout anchor={anchor} label={copy.phone.conversations.chooseProjectScreen.desktop} onClose={rows.onClose} width={WIDTH}>
      <DesktopRows {...rows} />
    </Popout>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    finding: {
      padding: space.sm,
    },
    refusal: {
      ...typography.meta,
      color: colors.toneError,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
  });

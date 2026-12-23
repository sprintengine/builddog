import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";

import type { DesktopTarget } from "../../api/desktopStudio";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { ComputerPicture } from "./ComputerPicture";
import { siteOf } from "./residentLines";
import { useComputer } from "./useComputer";

const words = copy.phone.residents.chat;

/**
 * The agent's browser at the foot of its chat, live. Pressing the picture
 * opens it full screen. When the agent asked for help, its reason and the way
 * to take control stand under the picture.
 */
export function ResidentBrowserCard({
  target,
  residentId,
  onOpen,
}: {
  target: DesktopTarget;
  residentId: string;
  onOpen: (take: boolean) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const focused = useIsFocused();
  const [width, setWidth] = useState(0);
  const { view, frames, onDrawn } = useComputer(target, residentId, { shown: focused, width });
  const last = frames[frames.length - 1];
  const shown = !!view?.available && (view.open || view.help !== null);
  return (
    <View onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}>
      {shown ? (
        <View style={styles.card}>
          {view.open ? (
            <Pressable
              accessibilityLabel={words.watchBrowser(siteOf(view.url))}
              accessibilityRole="button"
              onPress={() => onOpen(false)}
              style={[styles.picture, { aspectRatio: last && last.height > 0 ? last.width / last.height : 1.6 }]}
            >
              <ComputerPicture frames={frames} onDrawn={onDrawn} />
            </Pressable>
          ) : null}
          {view.help ? (
            <View style={styles.help}>
              <Text accessibilityLiveRegion="polite" style={styles.reason}>
                {view.help.reason}
              </Text>
              <PrimaryButton label={words.takeControl} onPress={() => onOpen(true)} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: { ...raisedCard(theme), borderRadius: radius.shell, overflow: "hidden" },
    picture: { width: "100%", maxHeight: 320, backgroundColor: theme.colors.bgActive },
    help: { gap: space.lg, padding: space.xl },
    reason: { ...typography.body, color: theme.colors.textPrimary },
  });

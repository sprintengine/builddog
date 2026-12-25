import { Linking, ScrollView, StyleSheet, Text } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { shortMachineName, type WebTarget } from "./webTargetsLogic";
import { copy } from "../../../../src/shared/copy";

/**
 * Web pages on the desktops this phone is paired with.
 *
 * What is listed is a dev server the desktop published on its tailnet
 * (`tailscale serve`), not the desktop's browser pane: the pane holds a
 * `localhost` URL, and localhost on a phone is the phone. Publishing is what
 * turns a loopback port into an origin a phone can actually reach.
 *
 * Tapping hands the URL to the system browser rather than an in-app WebView. A
 * dev server is a real application — it wants JavaScript, storage and cookies —
 * and the app's only WebView is deliberately the opposite of that (JS off,
 * incognito, for untrusted document HTML). The browser is also where a person
 * would want a preview: their own session, their own devtools.
 *
 * Every URL has already passed `isOpenableTailnetUrl` (`readWebTargets`).
 */
export function WebTargetsScreen({
  targets,
  isRefreshing,
  onRefresh,
  onBack,
  onOpen,
}: {
  targets: WebTarget[];
  isRefreshing: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onOpen: (target: WebTarget) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const refreshControl = useRefreshControl(onRefresh, isRefreshing);

  return (
    <ScreenFrame backLabel={copy.phone.web.webTargetsScreen.backToSettings} count={targets.length} onBack={onBack} title={copy.phone.web.webTargetsScreen.web}>
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        {targets.length === 0 ? (
          <Card>
            <Text style={styles.notice}>{copy.phone.web.webTargetsScreen.noWebPagesSharedYet}</Text>
          </Card>
        ) : (
          <Card variant="list">
            {targets.map((target, index) => (
              <CardRow
                accessibilityLabel={copy.phone.web.webTargetsScreen.openOnInYourBrowser(target.label, shortMachineName(target.machine))}
                chevron
                first={index === 0}
                key={target.id}
                meta={shortMachineName(target.machine)}
                onPress={() => onOpen(target)}
                title={target.label}
              />
            ))}
          </Card>
        )}
      </ScrollView>
    </ScreenFrame>
  );
}

/** Hands a validated target to the system browser. */
export function openWebTarget(target: WebTarget): void {
  Linking.openURL(target.url).catch(() => undefined);
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
      textAlign: "center",
    },
  });

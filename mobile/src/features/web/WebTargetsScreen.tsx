import { Linking, ScrollView } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { writeClipboard } from "../../components/clipboard";
import { BrowserGlyph, iconSize } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { StateBlock } from "../../components/StateBlock";
import { useToast } from "../../components/Toast";
import { shortMachineName, type WebTarget } from "./webTargetsLogic";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.web.webTargetsScreen;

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
}: {
  targets: WebTarget[];
  isRefreshing: boolean;
  onRefresh: () => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const contentStyle = useListContentStyle();
  const refreshControl = useRefreshControl(onRefresh, isRefreshing);

  // A phone with no browser set, or a browser that refuses, is said with the address to take elsewhere.
  const onOpen = (target: WebTarget) =>
    void Linking.openURL(target.url).catch(() =>
      toast.show({
        tone: "error",
        title: words.didNotOpen(target.label),
        action: {
          label: words.copyAddress,
          onPress: () => void writeClipboard(target.url).then((outcome) => outcome === "copied" && toast.show(words.copied, "success")),
        },
      }),
    );

  return (
    <ScreenFrame backLabel={copy.phone.web.webTargetsScreen.backToSettings} count={targets.length} onBack={onBack} title={copy.phone.web.webTargetsScreen.web}>
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        {targets.length === 0 ? (
          <StateBlock body={words.noWebPagesSharedYet} icon={<BrowserGlyph size={iconSize.md} tone="textMuted" />} title={words.noneTitle} />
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

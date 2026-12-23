import { useContext, type ReactNode, type RefObject } from "react";
import { RefreshControl, ScrollView, StyleSheet } from "react-native";
import { BottomTabBarHeightContext } from "@react-navigation/bottom-tabs";

import { useTheme, useThemedStyles } from "../theme/ThemeProvider";
import { space, type Theme } from "../theme/tokens";
import { KeyboardRoom, useFootInset } from "./KeyboardRoom";
import { Painting } from "./Painting";
import { PopoutHost } from "./Popout";
import { ScreenHeader, type ScreenGround } from "./ScreenHeader";
import { StaleSnapshotBanner } from "./StaleSnapshotBanner";

interface ScreenChromeProps {
  title?: string;
  eyebrow?: string;
  count?: number;
  onBack?: () => void;
  backLabel?: string;
  trailing?: ReactNode;
  monogram?: boolean;
  subtitle?: ReactNode;
  titleScale?: "nav" | "large";
  flush?: boolean;
  /**
   * `agent` for the conversation: its ground, header included. A painting's
   * name (`PaintingKind`) stands the screen on that painting in the BuildDog
   * themes, header included, and on the page in Dark and Light.
   */
  ground?: ScreenGround;
  /**
   * A picture of the screen's own, in the place of the theme's painting and in
   * every theme: an agent's, behind its chat. Words on it go on something raised.
   */
  backdrop?: ReactNode;
  /** Over the top bar's row: a search grown from a trailing button. */
  overlay?: ReactNode;
}

interface ScreenProps extends ScreenChromeProps {
  /** Wire pull-to-refresh on any screen that reads the desktop snapshot. */
  onRefresh?: () => void;
  refreshing?: boolean;
  /** For a screen that moves its own scroll: the scroller, and where it is as it moves. */
  scroller?: RefObject<ScrollView | null>;
  onScrolled?: (offset: number) => void;
  children: ReactNode;
}

/**
 * Scrolling screen for documents and forms: the whole body scrolls as one.
 * Lists do not belong here — they use `ScreenFrame` with a virtualized child, so
 * a 300-row list never mounts 300 rows.
 */
export function Screen({ onRefresh, refreshing = false, scroller, onScrolled, children, ...chrome }: ScreenProps) {
  const styles = useThemedStyles(createStyles);
  const refreshControl = useRefreshControl(onRefresh, refreshing);
  const bottomInset = useScreenBottomInset();

  return (
    <ScreenFrame {...chrome}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomInset + space["4xl"] }]}
        keyboardShouldPersistTaps="handled"
        onScroll={onScrolled ? (event) => onScrolled(event.nativeEvent.contentOffset.y) : undefined}
        ref={scroller}
        refreshControl={refreshControl}
        scrollEventThrottle={32}
        style={styles.scroll}
      >
        {children}
      </ScrollView>
    </ScreenFrame>
  );
}

/**
 * Fixed header, caller-owned body. The body is expected to be the scroll
 * container (a `FlatList`/`SectionList`), which is what keeps the header pinned
 * while the list scrolls under it, exactly as the mockups draw it.
 *
 * `staleMessage` is for the one case a list cannot state itself: rows are on
 * screen, so the list's own error empty-state never renders, but the read that
 * would have refreshed them failed. Pass it only when there are rows to be stale.
 */
export function ScreenFrame({
  children,
  staleMessage,
  backdrop,
  ...chrome
}: ScreenChromeProps & { staleMessage?: string | null; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);

  return (
    <PopoutHost style={[styles.root, chrome.ground === "agent" ? styles.agentGround : null]}>
      {backdrop ??
        (chrome.ground && chrome.ground !== "app" && chrome.ground !== "agent" ? <Painting kind={chrome.ground} /> : null)}
      <ScreenHeader {...chrome} ground={backdrop ? "scene" : chrome.ground} />
      {staleMessage ? <StaleSnapshotBanner message={staleMessage} /> : null}
      <KeyboardRoom style={styles.body}>
        {children}
      </KeyboardRoom>
    </PopoutHost>
  );
}

/**
 * The tab bar already reserves the home indicator; outside the tabs (the auth,
 * pairing, and session-status gate) the screen must reserve it itself. It is 0
 * while the keyboard is up, which covers that strip.
 */
export function useScreenBottomInset(): number {
  const tabBarHeight = useContext(BottomTabBarHeightContext);
  const footInset = useFootInset();
  return tabBarHeight ?? footInset;
}

/** Themed pull-to-refresh, or `undefined` when the screen has nothing to refresh. */
export function useRefreshControl(onRefresh: (() => void) | undefined, refreshing: boolean) {
  const { colors } = useTheme();

  if (!onRefresh) {
    return undefined;
  }

  return (
    <RefreshControl
      colors={[colors.textPrimary]}
      onRefresh={onRefresh}
      progressBackgroundColor={colors.bgSurface}
      refreshing={refreshing}
      tintColor={colors.textMuted}
    />
  );
}

/**
 * Content padding for a `ScreenFrame` list body, matching `Screen`'s canvas.
 * `gap` is the rhythm between rows: `space.xl` for blocks, `space.sm` for
 * dense list rows.
 */
export function useListContentStyle(gap: number = space.lg) {
  const styles = useThemedStyles(createStyles);
  const bottomInset = useScreenBottomInset();
  return [styles.content, { gap, paddingBottom: bottomInset + space["4xl"] }];
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.bgApp,
    },
    agentGround: {
      backgroundColor: colors.agentSurface,
    },
    body: {
      flex: 1,
    },
    // No ground of its own: the frame's shows, painting or page.
    scroll: {
      flex: 1,
    },
    // A 20px gutter and 12px between cards.
    content: {
      gap: space.lg,
      paddingHorizontal: space["2xl"],
      paddingTop: space.xl,
    },
  });

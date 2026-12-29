import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Linking, Modal, StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton } from "../../IconButton";
import { SkeletonBlock } from "../../Skeleton";
import { CloseIcon, iconSize } from "../../glyphs";
import { KeyboardRoom, useFootInset } from "../../KeyboardRoom";
import { useReducedMotion } from "../../motion";
import { useTheme, useThemedStyles } from "../../../theme/ThemeProvider";
import { radius, raisedControl, space, type Theme } from "../../../theme/tokens";
import { DRAWING_PLACEHOLDER_HEIGHT, SourceBlock, WellHeader, WellPlaceholder } from "../SourceBlock";
import { drawnFenceView } from "./diagramSource";
import {
  buildVisualPage,
  createVisualNavigationGate,
  linkHost,
  linkToOffer,
  readVisualMessage,
  VISUAL_DID_NOT_DRAW,
  VISUAL_DRAW_TIMEOUT_MS,
  VISUAL_EMPTY,
  VISUAL_FRAME_MAX_HEIGHT,
  visualCommentingScript,
  visualFrameHeight,
  visualPinsScript,
  visualThemeFor,
  visualThemeScript,
  visualTitle,
  waitsForHeight,
} from "./visualFrame";
import { visualCitation } from "../../../../../src/shared/visual-pick";
import { visualKey } from "../../../../../src/shared/chat-quotes";
import { useCommenting, type CommentPin, type CommentPlace } from "../Commenting";
import { useVisualComments } from "../visualComments";
import { copy as appCopy } from "../../../../../src/shared/copy";

/**
 * A reply's ```visual fence: the chart, table or drawing an agent wrote as
 * HTML and SVG, drawn in the reply as the desktop's chat draws it. While the
 * reply streams and the fence is not yet closed it is a placeholder, since
 * half a document draws as half a chart and its markup growing line by line
 * is noise (`drawnFenceView`). Then the visual, sized to what it holds (up to
 * the desktop's 900, past which it scrolls), with Open to see it full screen
 * and Source to read and copy what it was drawn from. One that is too large,
 * has nothing to draw, or never draws shows its source, with a note saying
 * why.
 *
 * It is drawn in the theme it first opens in; a later switch of light and
 * dark is handed to the running visual, so one with a script keeps its state.
 * How the WebView is sealed is `visualFrame.ts`'s to say.
 */
export function VisualBlock({ source, language, ready }: { source: string; language: string; ready: boolean }) {
  const styles = useThemedStyles(createStyles);
  const [showSource, setShowSource] = useState(false);
  const [viewing, setViewing] = useState(false);
  // Why it is shown as source, once something has said so; kept per source.
  const [failed, setFailed] = useState<{ source: string; note: string } | null>(null);
  const header = language || "visual";
  const note = failed?.source === source ? failed.note : null;
  const fail = useCallback((reason: string) => setFailed({ source, note: reason }), [source]);
  // Ready and not failed is a drawing here: the page shows its own
  // placeholder until it has drawn, since only it knows when that is.
  const view = drawnFenceView({ ready, failed: note !== null, drawn: true });
  if (view === "placeholder") return <WellPlaceholder label={header} loadingLabel={appCopy.phone.components.document.rich.visualBlock.drawingTheVisual} />;
  if (note) return <SourceBlock content={source} header={header} language="visual" note={appCopy.phone.components.document.rich.visualBlock.shownAsSource(note)} />;
  if (showSource) {
    return (
      <SourceBlock
        action={{ label: appCopy.phone.components.document.rich.visualBlock.visual, accessibilityLabel: appCopy.phone.components.document.rich.visualBlock.showTheVisual, onPress: () => setShowSource(false) }}
        content={source}
        header={header}
        language="visual"
      />
    );
  }
  return (
    <View style={styles.well}>
      <WellHeader
        action={{ label: appCopy.phone.components.document.rich.visualBlock.source, accessibilityLabel: appCopy.phone.components.document.rich.visualBlock.showTheVisualSSource, onPress: () => setShowSource(true) }}
        copy={source}
        label={header}
        open={{ accessibilityLabel: appCopy.phone.components.document.rich.visualBlock.openTheVisualFullScreen, onPress: () => setViewing(true) }}
      />
      <View style={styles.visual}>
        <VisualPage onFail={fail} source={source} />
      </View>
      <VisualViewer onClose={() => setViewing(false)} onFail={fail} source={source} visible={viewing} />
    </View>
  );
}

/**
 * The visual on its own, over everything, with a way back. It is a second
 * page built from the same source, laid out at the screen's width rather than
 * the reply's, so a chart that was cramped in the column gets the room it was
 * written for. It scrolls, and a pinch zooms it. A visual that fails here
 * fails in the reply too, which closes this, since both are the same source.
 * The modal draws nothing until it is opened, so a reply keeps one page per
 * visual.
 */
function VisualViewer({
  visible,
  source,
  onFail,
  onClose,
}: {
  visible: boolean;
  source: string;
  onFail: (note: string) => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const footInset = useFootInset();
  const { chat, turnId } = useVisualComments();
  const visual = useMemo(
    () => ({ content: source, name: visualTitle(source), kind: "drawing" as const, turnId }),
    [source, turnId],
  );
  const contentKey = useMemo(() => visualKey(source), [source]);
  const commenting = useCommenting({ chat, contentKey, cite: (at) => visualCitation(visual, at) });
  const close = () => {
    commenting.stop();
    onClose();
  };
  const words = appCopy.phone.components.document.rich.visualBlock;
  return (
    <Modal
      animationType={reducedMotion ? "none" : "fade"}
      onRequestClose={() => {
        if (!commenting.back()) close();
      }}
      // iOS keeps a modal upright unless it says otherwise. The app's own
      // orientations still apply: an iPad turns this to landscape, while a
      // phone, which the app holds upright, does not.
      supportedOrientations={["portrait", "landscape"]}
      transparent
      visible={visible}
    >
      <KeyboardRoom ownWindow style={styles.viewerRoom}>
      <View
        accessibilityViewIsModal
        style={[
          styles.viewer,
          {
            paddingTop: insets.top,
            paddingBottom: footInset,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.viewerBar}>
          {commenting.button}
          <IconButton icon={<CloseIcon size={iconSize.md} tone="textPrimary" />} label={words.closeTheVisual} onPress={close} />
        </View>
        <View style={styles.viewerPage}>
          <VisualPage
            commenting={commenting.on}
            fullScreen
            onComment={commenting.place}
            onFail={onFail}
            onPin={commenting.openPin}
            pins={commenting.pins}
            source={source}
          />
        </View>
        {commenting.foot}
      </View>
      </KeyboardRoom>
    </Modal>
  );
}

/**
 * The sealed page that a visual is drawn in: in a reply, full screen, and for
 * an artifact that is a page (`ArtifactBody.tsx`), whose content is trusted no
 * more than a reply's.
 */
export function VisualPage({
  source,
  onFail,
  maxHeight,
  fullScreen = false,
  commenting = false,
  onComment,
  pins,
  onPin,
}: {
  source: string;
  onFail: (note: string) => void;
  /** Its first so many points and no more, for a small still look at it. */
  maxHeight?: number;
  fullScreen?: boolean;
  /** A tap says where it was, and presses nothing in the visual. */
  commenting?: boolean;
  onComment?: (at: CommentPlace) => void;
  /** The comments that are on it, and what a tap on one of their pins does. Full screen only. */
  pins?: readonly CommentPin[];
  onPin?: (n: number) => void;
}) {
  const theme = useTheme();
  const styles = useThemedStyles(createStyles);
  const visualTheme = useMemo(() => visualThemeFor(theme), [theme]);
  // The page is built in the theme it first opens in; a switch is posted to it.
  const [openingTheme] = useState(visualTheme);
  const title = useMemo(() => visualTitle(source), [source]);
  const page = useMemo(
    () => buildVisualPage(source, openingTheme, title, { zoomable: fullScreen }),
    [source, openingTheme, title, fullScreen],
  );
  // A new page is a new gate: one page's spent latch must not admit the next's.
  const gate = useMemo(() => {
    void page;
    return createVisualNavigationGate();
  }, [page]);
  const webViewRef = useRef<WebView>(null);
  const [reported, setReported] = useState<number | null>(null);
  const lastOffered = useRef<number | null>(null);

  const refused = "error" in page ? page.error : null;
  useEffect(() => {
    if (refused) onFail(refused);
  }, [refused, onFail]);

  // A page that has loaded and still not said how tall it is has not drawn.
  // The clock starts at the page's load, not at mount: on Android every
  // WebView in the app shares one renderer, so a page can wait seconds to
  // start (a cold WebView, the diagram renderer busy with a chat's drawings)
  // and a clock from mount gave up on visuals that were about to draw. The
  // load ends only once the frame inside it has loaded, by which time its
  // height has been sent.
  const [loaded, setLoaded] = useState(false);
  const waiting = waitsForHeight({ loaded, reported, refused: refused !== null });
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => onFail(VISUAL_DID_NOT_DRAW), VISUAL_DRAW_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting, onFail]);

  // The page keeps the latest theme it is handed and passes it on once the
  // visual is listening, so a switch while it loads is not lost.
  const injectTheme = useCallback(() => {
    if (visualTheme !== openingTheme) webViewRef.current?.injectJavaScript(visualThemeScript(visualTheme));
  }, [visualTheme, openingTheme]);
  useEffect(injectTheme, [injectTheme]);

  const injectCommenting = useCallback(
    () => webViewRef.current?.injectJavaScript(visualCommentingScript(commenting)),
    [commenting],
  );
  useEffect(() => {
    if (fullScreen) injectCommenting();
  }, [fullScreen, injectCommenting]);

  // As text, so that pins drawn again as they were are not sent again.
  const pinsScript = visualPinsScript(
    (pins ?? []).map(({ n, spot, now }) => ({ n, ...spot, now, label: appCopy.phone.components.document.commenting.openPin(n) })),
    theme.colors,
  );
  const injectPins = useCallback(() => webViewRef.current?.injectJavaScript(pinsScript), [pinsScript]);
  useEffect(() => {
    if (fullScreen) injectPins();
  }, [fullScreen, injectPins]);

  if ("error" in page) return null;
  const scripted = page.scripted;

  const onMessage = (event: WebViewMessageEvent) => {
    const message = readVisualMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === "empty") {
      onFail(VISUAL_EMPTY);
    } else if (message.type === "height") {
      const height = visualFrameHeight(message.height);
      if (height !== null) setReported(message.height);
    } else if (message.type === "comment-at") {
      onComment?.({ spot: message.spot, pick: message.pick });
    } else if (message.type === "pin") {
      onPin?.(message.n);
    } else {
      const now = Date.now();
      const href = linkToOffer(message.href, { scripted, now, lastOfferedAt: lastOffered.current });
      if (!href) return;
      lastOffered.current = now;
      // The app cannot tell a tap from the visual's own script asking, so
      // nothing opens until the person says so.
      Alert.alert(appCopy.phone.components.document.rich.visualBlock.openHost(linkHost(href)), href, [
        { text: appCopy.phone.components.document.rich.visualBlock.cancel, style: "cancel" },
        {
          text: appCopy.phone.components.document.rich.visualBlock.open,
          onPress: () => {
            void Linking.openURL(href).catch(() => {
              /* No browser to hand it to. */
            });
          },
        },
      ]);
    }
  };

  const whole = reported === null ? null : visualFrameHeight(reported);
  const height = whole !== null && maxHeight !== undefined ? Math.min(whole, maxHeight) : whole;
  // Full screen, the page fills the screen and scrolls inside it whatever its height.
  const scrolls = fullScreen || (maxHeight === undefined && reported !== null && reported > VISUAL_FRAME_MAX_HEIGHT);
  return (
    <>
      {/* In the reply, the well keeps the placeholder's room until the visual
          has drawn, so it does not shrink to nothing and grow again. */}
      {!fullScreen && reported === null ? (
        <SkeletonBlock label={appCopy.phone.components.document.rich.visualBlock.drawingTheVisual} style={styles.placeholder} />
      ) : null}
      <WebView
        accessibilityLabel={title}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsInlineMediaPlayback={false}
        allowsLinkPreview={false}
        cacheEnabled={false}
        // An array: the native prop is one on both platforms. Only iOS's
        // wrapper turns a string into one; Android hands it on as it is, and
        // the new architecture's prop parser crashes the app on a string here.
        dataDetectorTypes={["none"]}
        domStorageEnabled={false}
        geolocationEnabled={false}
        incognito
        javaScriptCanOpenWindowsAutomatically={false}
        // The host page measures the visual and reports its height, which
        // takes a script; the visual itself runs in a frame sealed inside it.
        javaScriptEnabled
        mediaCapturePermissionGrantType="deny"
        mediaPlaybackRequiresUserAction
        mixedContentMode="never"
        nestedScrollEnabled={scrolls && !fullScreen}
        onContentProcessDidTerminate={() => onFail(VISUAL_DID_NOT_DRAW)}
        onError={() => onFail(VISUAL_DID_NOT_DRAW)}
        onLoadEnd={() => {
          setLoaded(true);
          injectTheme();
          if (fullScreen) {
            injectCommenting();
            injectPins();
          }
        }}
        onLoadStart={() => {
          if (gate.noteLoadStart() === "unauthorized") webViewRef.current?.stopLoading();
        }}
        onMessage={onMessage}
        onOpenWindow={() => undefined}
        onRenderProcessGone={() => onFail(VISUAL_DID_NOT_DRAW)}
        onShouldStartLoadWithRequest={(request) => gate.allow(request.url)}
        // Everything passes the whitelist so the gate above is the only exit
        // (a URL that fails it is handed to the system browser).
        originWhitelist={["*"]}
        overScrollMode="never"
        ref={webViewRef}
        scrollEnabled={scrolls}
        // Android's pinch zoom, for the full-screen page; the page's own
        // viewport is what allows it on iOS. Never in the reply.
        setBuiltInZoomControls={fullScreen}
        setDisplayZoomControls={false}
        setSupportMultipleWindows={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={scrolls}
        source={{ html: page.html, baseUrl: "" }}
        // One point tall until it says how tall it is: a WebView with no
        // height may never lay its page out. Full screen, it fills the screen.
        style={fullScreen ? styles.fullPage : [styles.page, { height: height ?? 1 }]}
        thirdPartyCookiesEnabled={false}
      />
    </>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    // The diagram's well (`ReplyBlocks.tsx`), so a visual and its source are the same block.
    well: {
      ...raisedControl(theme),
      borderRadius: radius.overlay,
      marginTop: space["2xs"],
      marginBottom: space.sm,
      overflow: "hidden",
    },
    visual: {
      padding: space.lg,
    },
    page: {
      backgroundColor: "transparent",
    },
    placeholder: { height: DRAWING_PLACEHOLDER_HEIGHT },
    viewer: { flex: 1, backgroundColor: colors.bgApp },
    viewerBar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: space.sm },
    viewerRoom: { flex: 1, backgroundColor: colors.bgApp },
    // The reply's well padding, so the visual does not run into the screen's edge.
    viewerPage: { flex: 1, paddingHorizontal: space.lg, paddingBottom: space.lg },
    fullPage: { flex: 1, backgroundColor: "transparent" },
  });
};

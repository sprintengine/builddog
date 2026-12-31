import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import { createSandboxNavigationGate } from "./htmlSandbox";
import { PICTURE_MARKER_PAGE, pictureMarker, type MarkerPage } from "./pictureMarker";

/**
 * The hidden page that draws a comment's ring on a copy of its picture
 * (`pictureMarker.ts`). It is mounted once in the app and there only while a
 * picture waits to be drawn, since each is several megabytes. It runs the
 * app's own script and nothing else, and every navigation is refused.
 */
export function PictureMarkerHost() {
  const wanted = useSyncExternalStore(pictureMarker.subscribe, pictureMarker.wanted, pictureMarker.wanted);
  return wanted ? <MarkerWebView /> : null;
}

function MarkerWebView() {
  const [generation, setGeneration] = useState(0);
  const gate = useMemo(() => {
    void generation;
    return createSandboxNavigationGate();
  }, [generation]);
  const webView = useRef<WebView>(null);
  useEffect(() => {
    const page: MarkerPage = {
      run: (script) => webView.current?.injectJavaScript(script),
      reset: () => setGeneration((current) => current + 1),
    };
    pictureMarker.attach(page);
    return () => pictureMarker.detach(page);
  }, [generation]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.frame}>
      <WebView
        key={generation}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        allowsLinkPreview={false}
        cacheEnabled={false}
        domStorageEnabled={false}
        geolocationEnabled={false}
        incognito
        javaScriptCanOpenWindowsAutomatically={false}
        javaScriptEnabled
        mixedContentMode="never"
        onContentProcessDidTerminate={() => setGeneration((current) => current + 1)}
        onMessage={(event) => pictureMarker.receive(event.nativeEvent.data)}
        onOpenWindow={() => undefined}
        onRenderProcessGone={() => setGeneration((current) => current + 1)}
        onLoadStart={() => {
          if (gate.noteLoadStart() === "unauthorized") webView.current?.stopLoading();
        }}
        onShouldStartLoadWithRequest={(request) => gate.allow(request.url)}
        originWhitelist={["*"]}
        ref={webView}
        scrollEnabled={false}
        setSupportMultipleWindows={false}
        source={{ html: PICTURE_MARKER_PAGE, baseUrl: "" }}
        style={styles.page}
        thirdPartyCookiesEnabled={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 1, left: 0, overflow: "hidden", position: "absolute", top: 0, width: 1, zIndex: -1 },
  page: { backgroundColor: "transparent", height: 1, width: 1 },
});

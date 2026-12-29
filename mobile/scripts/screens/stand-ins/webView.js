import { createElement, useEffect, useImperativeHandle, useRef } from "react";
import { View } from "react-native";

// A page inside the app, as a frame. It speaks the two halves of the native
// one's bridge that the app uses: the page's `ReactNativeWebView.postMessage`,
// and the app's `injectJavaScript`. The gates on where a page may go are not
// tried here, since the only pages are the fixtures' own.
export function WebView({ ref, source, style, accessibilityLabel, injectedJavaScript, onLoadStart, onLoad, onLoadEnd, onMessage }) {
  const frame = useRef(null);
  const latest = useRef({ onMessage });
  latest.current = { onMessage };
  const run = (script) => frame.current?.contentWindow?.eval(script);

  useImperativeHandle(ref, () => ({ injectJavaScript: run, reload: () => undefined, stopLoading: () => undefined }));

  // The bridge has to be there before the page's first script runs, and the
  // document is written rather than given as `srcdoc` so that it is.
  useEffect(() => {
    if (source?.html === undefined) return;
    onLoadStart?.({ nativeEvent: {} });
    const inner = frame.current.contentWindow;
    inner.document.open();
    inner.ReactNativeWebView = {
      postMessage: (data) => setTimeout(() => latest.current.onMessage?.({ nativeEvent: { data: String(data) } })),
    };
    inner.document.write(source.html);
    inner.document.close();
    const loaded = () => {
      if (injectedJavaScript) run(injectedJavaScript);
      onLoad?.({ nativeEvent: {} });
      onLoadEnd?.({ nativeEvent: {} });
    };
    if (inner.document.readyState === "complete") loaded();
    else inner.addEventListener("load", loaded);
    // One document for the life of the frame: a new page is a new `key` in the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A browser paints a ground behind a frame whose page has another colour
  // scheme than the element that holds it, which a phone's transparent one has not.
  const scheme = /color-scheme: (dark|light)/u.exec(source?.html ?? "")?.[1];
  return createElement(
    View,
    { style: [{ flex: 1, overflow: "hidden" }, style] },
    createElement("iframe", {
      ref: frame,
      title: accessibilityLabel ?? "",
      src: source?.uri,
      style: { border: 0, width: "100%", height: "100%", background: "transparent", ...(scheme ? { colorScheme: scheme } : {}) },
    }),
  );
}
export default WebView;

/**
 * The navigation decision for a WebView that renders a document the app injected, kept free of React
 * Native imports so it can be pinned under `node --test`.
 *
 * The document under review authors every URL it proposes, so a URL *pattern*
 * cannot identify the initial load: `<meta http-equiv="refresh"
 * content="0;url=about:blank">` and `<a href="about:blank">` both wear the same
 * shape and need no JavaScript. The initial load is an event, not a URL.
 *
 * It is also not simply "the first request", because the two platforms disagree
 * about whether the initial load is a request at all:
 *
 * - iOS  — `loadHTMLString` runs through `decidePolicyForNavigationAction`, so
 *   the gate is asked about `about:blank` before the document exists.
 * - Android — `loadDataWithBaseURL` never calls `shouldOverrideUrlLoading`, so
 *   the gate's first question is already the document's first escape attempt.
 *   Latching "the first request" would wave that one through.
 *
 * So the latch is one-shot *and* only the initial-document URL may consume it,
 * and `settle()` slams it shut the moment the WebView starts loading — which on
 * Android (`onPageStarted`) happens before any in-page navigation can be
 * proposed. Every later request is refused whatever URL it wears.
 */
export interface SandboxNavigationGate {
  /** True only for the WebView's own initial load of the injected document. */
  allow(url: string): boolean;
  /**
   * Called whenever the WebView reports a load beginning. The first is the
   * injected document. A second means something started loading that `allow`
   * never approved — on Android `shouldOverrideUrlLoading` does not fire for
   * POST-method requests, so a `<form method="post">` submit is invisible to the
   * request gate and only surfaces here. The caller must stop it.
   */
  noteLoadStart(): "initial" | "unauthorized";
}

// The URLs a WebView reports for `source={{ html, baseUrl: "" }}`: `about:blank`
// on iOS, the empty string if a platform ever reports no base document. No
// `data:` URL is ever legitimate here — the document is injected, never fetched.
const initialDocumentUrls: readonly string[] = ["about:blank", ""];

export function createSandboxNavigationGate(): SandboxNavigationGate {
  let settled = false;
  let loadStarted = false;

  return {
    allow(url: string): boolean {
      if (settled || !initialDocumentUrls.includes(url)) {
        return false;
      }
      settled = true;
      return true;
    },
    noteLoadStart(): "initial" | "unauthorized" {
      if (loadStarted) {
        return "unauthorized";
      }
      loadStarted = true;
      settled = true;
      return "initial";
    },
  };
}

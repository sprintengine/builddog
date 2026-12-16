/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { createSandboxNavigationGate } = require(path.join(buildRoot, "src/components/document/htmlSandbox.js"));

// iOS: `loadHTMLString` asks the gate about `about:blank` before the document exists.
test("the initial document load is allowed exactly once", () => {
  const gate = createSandboxNavigationGate();
  assert.equal(gate.allow("about:blank"), true);

  // A document that navigates itself back to about:blank wears the same URL as
  // the initial load. The latch is spent, so it is refused.
  assert.equal(gate.allow("about:blank"), false);
  assert.equal(gate.allow("about:blank"), false);
});

test("an empty base-document url is treated as the initial load, and is also one-shot", () => {
  const gate = createSandboxNavigationGate();
  assert.equal(gate.allow(""), true);
  assert.equal(gate.allow(""), false);
  assert.equal(gate.allow("about:blank"), false);
});

// Android: `loadDataWithBaseURL` never reaches `shouldOverrideUrlLoading`, so the
// gate's *first* question is the document's first escape attempt. Latching "the
// first request" would admit it; only an initial-document URL may spend the latch.
test("the first request is refused when it is not the initial document url", () => {
  for (const url of [
    "https://example.com/external",
    "http://example.com/external",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "data:text/html;base64,PHNjcmlwdD4=",
    "file:///etc/passwd",
    // The app's own deep-link scheme and the one it was renamed from. A
    // sandboxed document must never be able to drive an app link.
    "sprintengine://mobile-auth/callback",
    "multicode-companion://mobile-auth/callback",
    "about:srcdoc",
    "about:blank#fragment",
    "ABOUT:BLANK",
  ]) {
    const gate = createSandboxNavigationGate();
    assert.equal(gate.allow(url), false, `${url} must never be allowed, even as the first request`);

    // and refusing it must not spend the latch in a way that admits the next one
    assert.equal(gate.allow(url), false, `${url} must stay refused`);
  }
});

// Android: `onPageStarted` fires for the programmatic load before the document
// can propose anything, so the latch is already shut by the time links exist.
test("the first load start shuts the gate even when no request ever arrived", () => {
  const gate = createSandboxNavigationGate();
  assert.equal(gate.noteLoadStart(), "initial");

  assert.equal(gate.allow("about:blank"), false);
  assert.equal(gate.allow(""), false);
  assert.equal(gate.allow("https://example.com"), false);
});

// iOS: the request gate approves `about:blank`, then the same load reports its
// start. That must still read as the initial load, not as an escape.
test("the load start following the approved initial request is not unauthorized", () => {
  const gate = createSandboxNavigationGate();
  assert.equal(gate.allow("about:blank"), true);
  assert.equal(gate.noteLoadStart(), "initial");
});

// Android: `shouldOverrideUrlLoading` never sees a POST, so a form submit reaches
// the WebView unasked and only shows up as a second load start.
test("a second load start is unauthorized — the form-POST backstop", () => {
  const gate = createSandboxNavigationGate();
  assert.equal(gate.noteLoadStart(), "initial");

  assert.equal(gate.noteLoadStart(), "unauthorized");
  assert.equal(gate.noteLoadStart(), "unauthorized");
});

test("a load start after an approved initial request still guards the second load", () => {
  const gate = createSandboxNavigationGate();
  gate.allow("about:blank");
  assert.equal(gate.noteLoadStart(), "initial");
  assert.equal(gate.noteLoadStart(), "unauthorized");
});

// A new document (the `html` prop changed) gets a new gate; one document's spent
// latch must never leak into the next one, nor a settled gate outlive its source.
test("each gate is independent", () => {
  const first = createSandboxNavigationGate();
  assert.equal(first.allow("about:blank"), true);
  assert.equal(first.allow("about:blank"), false);
  assert.equal(first.noteLoadStart(), "initial");

  const second = createSandboxNavigationGate();
  assert.equal(second.allow("about:blank"), true);
  assert.equal(second.allow("https://example.com"), false);
  assert.equal(second.noteLoadStart(), "initial");
});

// The refusal is what the reader sees: every blocked URL must reach the caller
// so the surface can say so, rather than silently doing nothing.
test("anchor, target=_blank, form post and redirect targets are all refused after load", () => {
  const gate = createSandboxNavigationGate();
  gate.allow("about:blank"); // initial load

  const blocked = [
    "https://example.com/external", // <a href>
    "https://example.com/blank", // <a target="_blank">
    "https://example.com/post", // <form method="post">
    "https://example.com/meta-refresh", // <meta http-equiv="refresh">
    "https://example.com/iframe-subframe", // cross-origin <iframe>
    "about:blank", // <meta http-equiv="refresh" content="0;url=about:blank">
    "data:text/html,<h1>replaced</h1>", // data: document swap
  ];

  for (const url of blocked) {
    assert.equal(gate.allow(url), false, `${url} must be refused`);
  }
});

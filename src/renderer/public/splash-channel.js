// The splash's channel: whether this is the nightly plate. Its own file rather
// than inline, so that the window's Content-Security-Policy allows the app's
// own scripts and no inline ones (src/shared/app-window-csp.ts).
// Blocking and first on purpose: it has to land before the first paint,
// which is the whole reason the channel travels in the URL rather than
// over IPC the way progress does.
;(function () {
  try {
    if (new URLSearchParams(location.search).get('channel') === 'nightly') {
      document.documentElement.setAttribute('data-channel', 'nightly')
    }
  } catch {
    // No URL API means no variant; the stable plate is the safe default.
  }
})()

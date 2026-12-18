// The splash's progress, as main reports it. Its own file rather than inline,
// so that the window's Content-Security-Policy allows the app's own scripts and
// no inline ones (src/shared/app-window-csp.ts).
// Tiny on purpose. `window.api` comes from the preload, which is a
// main-process-side script and not the app bundle.
;(function () {
  var status = document.getElementById('status')
  var fill = document.getElementById('rail-fill')
  var api = window.api
  if (!api || typeof api.onSplashProgress !== 'function') return
  api.onSplashProgress(function (update) {
    if (typeof update.status === 'string') status.textContent = update.status
    if (typeof update.progress === 'number') {
      var clamped = Math.max(0, Math.min(1, update.progress))
      fill.style.width = clamped * 100 + '%'
    }
  })
})()

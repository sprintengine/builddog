// The theme pre-paint, run as a classic blocking script before any CSS
// evaluates. A file rather than an inline script so the web client's
// Content-Security-Policy needs no 'unsafe-inline' for scripts (phase 9
// spec, 3.1). Served from the renderer's public directory beside index.html,
// in the desktop build and the web build alike.
//
// Paint the persisted theme before any CSS evaluates, so the person never sees
// a flash of the wrong one. The window keeps a copy of each theme in use
// (utils/themePaint.ts): the id that `data-theme` carries, its scheme for
// `data-mode`, and the variables its colours set on <html>. Dark and Light
// set none, because the stylesheet is the whole of them. The copy is checked
// here as a theme file is checked (content-themes.ts in the extension SDK):
// only the names on the fixed list become variables, and every value must be
// a plain colour, or a short shadow for the drawer's. A copy that fails is
// not painted at all. This script cannot import either module, so it repeats
// the list and the rule, and hooks/useAppTheme.test.tsx holds them together.
//
// No theme-id allow-list here on purpose: the React-side store normalizer
// (normalizeAppearanceSettings in settingsSlice.ts) is the single source of
// truth for valid ids. With no copy for the chosen theme, the first frame is
// Dark, or Light when Light is the theme, until React mounts.
;(function () {
  var NAMES = [
    '--bg-app',
    '--bg-surface',
    '--bg-surface-raised',
    '--bg-hover',
    '--bg-active',
    '--bg-selected',
    '--bg-selected-resting',
    '--surface-overlay-backdrop',
    '--text-strong',
    '--text-default',
    '--text-muted',
    '--text-subtle',
    '--text-disabled',
    '--text-on-accent',
    '--border-subtle',
    '--border-default',
    '--border-strong',
    '--border-focus',
    '--accent-primary',
    '--accent-primary-hover',
    '--accent-primary-soft',
    '--accent-primary-soft-strong',
    '--tone-neutral',
    '--tone-accent',
    '--tone-good',
    '--tone-warn',
    '--tone-error',
    '--tone-error-ink',
    '--tone-neutral-soft',
    '--tone-accent-soft',
    '--tone-good-soft',
    '--tone-warn-soft',
    '--tone-error-soft',
    '--sem-color-diff-added',
    '--sem-color-diff-removed',
    '--sem-syntax-foreground',
    '--sem-syntax-comment',
    '--sem-syntax-keyword',
    '--sem-syntax-string',
    '--sem-syntax-number',
    '--sem-syntax-function',
    '--sem-syntax-type',
    '--scrollbar-thumb',
    '--scrollbar-thumb-hover',
    '--skeleton-shimmer-low',
    '--skeleton-shimmer-high',
    '--terminal-bg',
    '--terminal-fg',
    '--terminal-ansi-black',
    '--terminal-ansi-red',
    '--terminal-ansi-green',
    '--terminal-ansi-yellow',
    '--terminal-ansi-blue',
    '--terminal-ansi-magenta',
    '--terminal-ansi-cyan',
    '--terminal-ansi-white',
    '--terminal-ansi-bright-black',
    '--terminal-ansi-bright-red',
    '--terminal-ansi-bright-green',
    '--terminal-ansi-bright-yellow',
    '--terminal-ansi-bright-blue',
    '--terminal-ansi-bright-magenta',
    '--terminal-ansi-bright-cyan',
    '--terminal-ansi-bright-white',
    '--shadow-drawer',
    '--side-lines',
  ]
  var BYTE = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
  var ALPHA = '(?:0|1|0?\\.\\d{1,4}|1\\.0{1,4})'
  var COLOR =
    '(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgb\\(\\s*' +
    BYTE +
    '\\s*,\\s*' +
    BYTE +
    '\\s*,\\s*' +
    BYTE +
    '\\s*\\)|rgba\\(\\s*' +
    BYTE +
    '\\s*,\\s*' +
    BYTE +
    '\\s*,\\s*' +
    BYTE +
    '\\s*,\\s*' +
    ALPHA +
    '\\s*\\))'
  var LENGTH = '(?:0|-?\\d{1,3}(?:\\.\\d{1,2})?px)'
  var LAYER = '(?:inset\\s+)?' + LENGTH + '(?:\\s+' + LENGTH + '){1,3}\\s+' + COLOR
  var COLOR_RE = new RegExp('^' + COLOR + '$')
  var SHADOW_RE = new RegExp('^' + LAYER + '(?:\\s*,\\s*' + LAYER + '){0,3}$')
  var has = Object.prototype.hasOwnProperty
  // The stored copy for a theme, or null when there is none or it fails the check.
  function storedPaint(id) {
    var stored = JSON.parse(window.localStorage.getItem('builddog-theme-paint') || 'null')
    var paint = stored && typeof stored === 'object' && has.call(stored, id) ? stored[id] : null
    if (!paint || typeof paint !== 'object') return null
    if (typeof paint.theme !== 'string' || !/^[\w.-]{1,210}$/.test(paint.theme)) return null
    if (paint.scheme !== 'light' && paint.scheme !== 'dark') return null
    if (!paint.vars || typeof paint.vars !== 'object') return null
    for (var name in paint.vars) {
      if (!has.call(paint.vars, name)) continue
      var value = paint.vars[name]
      if (NAMES.indexOf(name) === -1 || typeof value !== 'string') return null
      if (!(name === '--shadow-drawer' ? SHADOW_RE : COLOR_RE).test(value)) return null
    }
    return paint
  }
  // The bundle imported by index.css keys its dark values off data-mode, and
  // its bare :root is the LIGHT tier, the inverse of this app's dark-default
  // :root. Without data-mode the first frame resolves a dark theme's aliased
  // surfaces to the bundle's light values: the white flash this script exists
  // to prevent.
  function applyPaint(paint) {
    var root = document.documentElement
    for (var name in paint.vars) if (has.call(paint.vars, name)) root.style.setProperty(name, paint.vars[name])
    root.setAttribute('data-theme', paint.theme)
    root.setAttribute('data-mode', paint.scheme)
  }
  var paint = { theme: 'dark', scheme: 'dark', vars: {} }
  try {
    var KEY = 'sprintengine-app-settings'
    var raw = window.localStorage.getItem(KEY)
    var persisted = raw ? JSON.parse(raw) : null
    var theme =
      persisted &&
      persisted.state &&
      persisted.state.appSettings &&
      persisted.state.appSettings.appearance &&
      persisted.state.appSettings.appearance.theme
    if (!theme || theme === 'system') {
      // The theme the person chose for each side of the OS's switch
      // (systemLightTheme / systemDarkTheme), Light and Dark when none is
      // stored. Mirrors resolveAppTheme() in shared/app-theme.ts.
      var stored = persisted && persisted.state && persisted.state.appSettings && persisted.state.appSettings.appearance
      var mql = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)')
      theme =
        mql && mql.matches
          ? (stored && typeof stored.systemLightTheme === 'string' && stored.systemLightTheme) || 'light'
          : (stored && typeof stored.systemDarkTheme === 'string' && stored.systemDarkTheme) || 'dark'
    }
    paint = storedPaint(theme) || { theme: theme, scheme: theme === 'light' ? 'light' : 'dark', vars: {} }
    applyPaint(paint)
    // Window material must be stamped just as synchronously: main
    // already created the window with vibrancy (glass) or the theme's
    // opaque canvas (tinted, solid), so a late attribute would flash the
    // wrong canvas. Same no-allow-list stance as the theme — the store
    // normalizer owns validity.
    var material =
      persisted &&
      persisted.state &&
      persisted.state.appSettings &&
      persisted.state.appSettings.appearance &&
      persisted.state.appSettings.appearance.windowMaterial
    // Mirrors effectiveWindowMaterial() in shared/app-theme.ts: an explicit
    // solid or tinted is kept; anything else (glass, or nothing persisted
    // on a first launch) is the platform default — glass on macOS,
    // tinted where there is no vibrancy. A browser tab has no window
    // material at all (no preload put a `window.api` here before this
    // script): solid, or a Mac browser would draw a transparent canvas
    // over nothing.
    var inBrowserTab = typeof window.api === 'undefined'
    var effective = inBrowserTab
      ? 'solid'
      : material === 'solid' || material === 'tinted'
        ? material
        : navigator.platform.indexOf('Mac') === 0
          ? 'glass'
          : 'tinted'
    var glass = effective === 'glass'
    if (effective !== 'solid') {
      document.documentElement.setAttribute('data-window-material', effective)
    }
    // Paint the canvas background immediately (before the bundled CSS
    // loads) so first launch never flashes the wrong scale. The exact
    // per-theme bg takes over once index.css applies; this is just the
    // pre-paint guard. A theme with a stored copy pre-paints its own canvas;
    // Dark and Light paint a near-black or a near-white one. Under glass
    // the canvas must stay unpainted — an opaque html background would
    // sit in front of the window vibrancy and block the frost.
    if (!glass) {
      document.documentElement.style.backgroundColor =
        paint.vars['--bg-app'] || (paint.scheme === 'light' ? '#f6f6f4' : '#08090b')
    }
    // The chat's width and text contrast, stamped as early for the same
    // reason: a restored chat would otherwise draw one frame at full
    // width and the theme's own contrast. Mirrors applyChatAppearance()
    // in hooks/useAppTheme.ts and normalizeChatContrast() in
    // shared/app-theme.ts (85–200 in steps of 5, 100 is the default).
    var appearance =
      persisted && persisted.state && persisted.state.appSettings && persisted.state.appSettings.appearance
    // No stored appearance at all is a new install, which opens on
    // Comfortable; a stored one without a width predates the setting and
    // keeps Full (DEFAULT_CHAT_WIDTH and LEGACY_CHAT_WIDTH in shared/app-theme.ts).
    var chatWidth = appearance ? appearance.chatWidth : 'comfortable'
    document.documentElement.setAttribute(
      'data-chat-width',
      chatWidth === 'comfortable' || chatWidth === 'wide' ? chatWidth : 'full',
    )
    var chatContrast = appearance && appearance.chatContrast
    if (typeof chatContrast === 'number' && isFinite(chatContrast)) {
      chatContrast = Math.min(200, Math.max(85, Math.round(chatContrast / 5) * 5))
      if (chatContrast !== 100) {
        document.documentElement.setAttribute('data-chat-contrast', chatContrast < 100 ? 'lower' : 'higher')
        document.documentElement.style.setProperty('--chat-contrast-keep', Math.min(chatContrast, 100) + '%')
        document.documentElement.style.setProperty('--chat-contrast-boost', Math.max(chatContrast - 100, 0) / 2 + '%')
      }
    }
  } catch {
    applyPaint({ theme: 'dark', scheme: 'dark', vars: {} })
    document.documentElement.style.backgroundColor = '#08090b'
  }
})()

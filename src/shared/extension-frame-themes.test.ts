import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { THEME_TOKENS } from '../../packages/extension-sdk/src/index'
import { APP_THEMES, LIGHT_SURFACE_THEMES } from './app-theme'
import { EXTENSION_FRAME_THEMES } from './extension-frame-themes.generated'

// The server draws a browser's frame in its theme from a table built from the
// app's stylesheet. The table must be the one the build would write now, and
// hold every token of every built-in theme.

test('the frame themes are the ones the stylesheet gives now', async () => {
  const { buildFrameThemes, renderFrameThemes } = (await import(
    // @ts-expect-error A build script, not part of the typed program.
    '../../scripts/build-extension-frame-themes.mjs'
  )) as { buildFrameThemes(): unknown; renderFrameThemes(themes: unknown): string }
  const written = readFileSync(join(__dirname, 'extension-frame-themes.generated.ts'), 'utf8')
  assert.equal(written, renderFrameThemes(buildFrameThemes()), 'run node scripts/build-extension-frame-themes.mjs')
})

test('every built-in theme has every token, in its own light or dark', () => {
  for (const theme of APP_THEMES) {
    if (!theme.resolved) continue
    const frame = EXTENSION_FRAME_THEMES[theme.resolved]
    assert.ok(frame, theme.resolved)
    assert.deepEqual(Object.keys(frame.tokens).sort(), [...THEME_TOKENS].sort(), theme.resolved)
    assert.equal(frame.colorScheme, LIGHT_SURFACE_THEMES.includes(theme.resolved) ? 'light' : 'dark', theme.resolved)
  }
})

test('a frame rounds and floats by the design system, in light and in dark', () => {
  // design-system/foundations/tokens.css: `:root` holds the light values and
  // `[data-mode="dark"]` the dark ones it overrides.
  const tokens = readFileSync(join(__dirname, '..', '..', 'design-system', 'foundations', 'tokens.css'), 'utf8')
  const darkAt = tokens.search(/^\[data-mode="dark"\]\s*\{/mu)
  assert.ok(darkAt > 0, 'tokens.css has no dark block')
  const valueIn = (css: string, name: string): string | undefined =>
    new RegExp(`${name}:\\s*([^;]+);`, 'u').exec(css)?.[1]?.trim()
  const radius = {
    '--radius-xs': valueIn(tokens, '--sem-radius-chip'),
    '--radius-sm': valueIn(tokens, '--sem-radius-control'),
    '--radius-md': valueIn(tokens, '--sem-radius-overlay'),
    '--radius-lg': valueIn(tokens, '--sem-radius-shell'),
  }
  const popover = {
    light: valueIn(tokens.slice(0, darkAt), '--sem-shadow-popover'),
    dark: valueIn(tokens.slice(darkAt), '--sem-shadow-popover'),
  }
  assert.ok(popover.light && popover.dark && popover.light !== popover.dark, 'one popover shadow per mode')
  for (const [id, frame] of Object.entries(EXTENSION_FRAME_THEMES)) {
    for (const [name, value] of Object.entries(radius)) {
      assert.ok(value, name)
      assert.equal(frame.tokens[name], value, `${id} ${name}`)
    }
    assert.ok(frame.tokens['--shadow-popover'], `${id} --shadow-popover`)
  }
  assert.equal(EXTENSION_FRAME_THEMES.light!.tokens['--shadow-popover'], popover.light)
  assert.equal(EXTENSION_FRAME_THEMES.dark!.tokens['--shadow-popover'], popover.dark)
})

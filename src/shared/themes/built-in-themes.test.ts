import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { parseThemeFile } from '../../../packages/extension-sdk/src/content-themes'
// @ts-expect-error A build script, not part of the typed program.
import { rootVariables } from '../../../scripts/theme-root-variables.mjs'
import { BUILT_IN_THEME_FILES, themeVariables } from './built-in-themes'
import { completeTheme } from './complete-theme'

// The fixture holds every custom property on <html> for each built-in theme,
// with every `var()` resolved, as the stylesheet painted it before the themes
// became files. It was checked once against Chromium's own computed values.
// A change that is meant to alter a built-in theme rewrites it with
// `UPDATE_THEME_VARIABLES=1 npx vitest run src/shared/themes/built-in-themes.test.ts`,
// so that the change shows in review.
const root = process.cwd()
const FIXTURE = join(root, 'tests', 'fixtures', 'built-in-theme-variables.json')
const stylesheets = [
  readFileSync(join(root, 'design-system', 'foundations', 'tokens.css'), 'utf8'),
  readFileSync(join(root, 'src', 'renderer', 'src', 'assets', 'index.css'), 'utf8'),
]

const BASE_THEMES = { dark: { scheme: 'dark', colors: {} }, light: { scheme: 'light', colors: {} } } as const
const themes = { ...BASE_THEMES, ...BUILT_IN_THEME_FILES }

function painted(id: keyof typeof themes): Record<string, string> {
  const theme = themes[id]
  return (rootVariables as (sheets: string[], attributes: object, inline: object) => Record<string, string>)(
    stylesheets,
    { 'data-theme': id, 'data-mode': theme.scheme },
    themeVariables(completeTheme(theme).colors),
  )
}

test('every built-in theme file passes the check that a theme from an extension passes', () => {
  for (const id of Object.keys(BUILT_IN_THEME_FILES)) {
    const result = parseThemeFile(readFileSync(join(root, 'src', 'shared', 'themes', `${id}.json`), 'utf8'))
    assert.ok(result.ok, `${id}: ${result.ok ? '' : JSON.stringify(result.issues)}`)
  }
})

test('every built-in theme sets each colour that would otherwise be worked out for it', () => {
  for (const [id, theme] of Object.entries(BUILT_IN_THEME_FILES))
    assert.deepEqual(completeTheme(theme).colors, theme.colors, id)
})

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const BUILDDOG_THEMES = ['builddog-light', 'builddog-dark'] as const

test("BuildDog's own themes keep their text and the text on the accent readable", () => {
  for (const id of BUILDDOG_THEMES) {
    const colors = BUILT_IN_THEME_FILES[id].colors
    assert.ok(contrast(colors.textOnAccent!, colors.accent!) >= 4.5, `${id}: the text on the accent`)
    assert.ok(contrast(colors.textOnAccent!, colors.accentHover!) >= 4.5, `${id}: the text on the hovered accent`)
    assert.ok(contrast(colors.toneErrorInk!, colors.toneError!) >= 4.5, `${id}: the text on an error`)
    for (const surface of ['bgApp', 'bgSurface', 'bgSurfaceRaised'] as const)
      for (const ink of ['textStrong', 'textDefault', 'textMuted', 'textSubtle'] as const)
        assert.ok(contrast(colors[ink]!, colors[surface]!) >= 4.5, `${id}: ${ink} on ${surface}`)
  }
})

test("only BuildDog's own themes draw lines over the rail and the chat list, in their ink at a low strength", () => {
  for (const [id, theme] of Object.entries(BUILT_IN_THEME_FILES)) {
    const lines = theme.colors.sideLines
    if (!(BUILDDOG_THEMES as readonly string[]).includes(id)) {
      assert.equal(lines, undefined, id)
      continue
    }
    const match = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(lines ?? '')
    assert.ok(match, `${id}: sideLines is an rgba() colour`)
    const ink = theme.colors.textStrong!
    const channels = [1, 3, 5].map((index) => parseInt(ink.slice(index, index + 2), 16))
    assert.deepEqual(match.slice(1, 4).map(Number), channels, `${id}: the lines are the theme's ink`)
    const alpha = Number(match[4])
    assert.ok(alpha >= 0.04 && alpha <= 0.07, `${id}: the lines are faint`)
  }
})

test('each built-in theme paints exactly the root variables that it painted as a stylesheet block', () => {
  const now = Object.fromEntries(Object.keys(themes).map((id) => [id, painted(id as keyof typeof themes)]))
  if (process.env.UPDATE_THEME_VARIABLES === '1') writeFileSync(FIXTURE, `${JSON.stringify(now, null, 2)}\n`)
  const before = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, Record<string, string>>
  assert.deepEqual(Object.keys(now).sort(), Object.keys(before).sort())
  for (const id of Object.keys(before)) assert.deepEqual(now[id], before[id], id)
})

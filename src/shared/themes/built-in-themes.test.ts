import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { parseThemeFile } from '../../../packages/extension-sdk/src/content-themes'
// @ts-expect-error A build script, not part of the typed program.
import { rootVariables } from '../../../scripts/theme-root-variables.mjs'
import { BASE_THEMES, BUILT_IN_THEME_FILES, themeVariables } from './built-in-themes'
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

test('each built-in theme paints exactly the root variables that it painted as a stylesheet block', () => {
  const now = Object.fromEntries(Object.keys(themes).map((id) => [id, painted(id as keyof typeof themes)]))
  if (process.env.UPDATE_THEME_VARIABLES === '1') writeFileSync(FIXTURE, `${JSON.stringify(now, null, 2)}\n`)
  const before = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, Record<string, string>>
  assert.deepEqual(Object.keys(now).sort(), Object.keys(before).sort())
  for (const id of Object.keys(before)) assert.deepEqual(now[id], before[id], id)
})

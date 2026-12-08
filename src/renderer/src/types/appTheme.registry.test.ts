import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { APP_THEMES } from '../../../shared/app-theme'
import { BUILT_IN_THEME_FILES } from '../../../shared/themes/built-in-themes'
// @ts-expect-error A build script, not part of the typed program.
import { rootVariables } from '../../../../scripts/theme-root-variables.mjs'

// A built-in theme lives in two places: its row in APP_THEMES and, for every
// theme but Dark and Light, its file in src/shared/themes. These tests notice
// when one was missed, which otherwise shows up only as a theme that paints
// the default Dark.

const root = process.cwd()
const resolvedThemes = APP_THEMES.flatMap((theme) => (theme.resolved ? [theme] : []))

test('every theme in the picker but Dark and Light has a file, and every file is in the picker', () => {
  const files = readdirSync(join(root, 'src', 'shared', 'themes'))
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .sort()
  assert.deepEqual(Object.keys(BUILT_IN_THEME_FILES).sort(), files)
  assert.deepEqual(
    resolvedThemes
      .map((theme) => theme.id)
      .filter((id) => id !== 'dark' && id !== 'light')
      .sort(),
    files,
  )
})

test("Dark and Light's swatches show the colours that the stylesheet's two bases paint", () => {
  // The picker draws every theme from its swatch while the document wears one
  // of them. The files' swatches are their own colours; Dark's and Light's are
  // written out by hand, so they are held to what the stylesheet resolves.
  const stylesheets = [
    readFileSync(join(root, 'design-system', 'foundations', 'tokens.css'), 'utf8'),
    readFileSync(join(root, 'src', 'renderer', 'src', 'assets', 'index.css'), 'utf8'),
  ]
  const variables = {
    bgApp: '--bg-app',
    bgSurface: '--bg-surface',
    bgSurfaceRaised: '--bg-surface-raised',
    accent: '--accent-primary',
    textStrong: '--text-strong',
  } as const
  for (const id of ['dark', 'light'] as const) {
    const theme = resolvedThemes.find((candidate) => candidate.id === id)!
    const painted = (rootVariables as (sheets: string[], attributes: object) => Record<string, string>)(stylesheets, {
      'data-theme': id,
      'data-mode': id,
    })
    for (const [field, variable] of Object.entries(variables))
      assert.equal(
        theme.swatches![field as keyof typeof variables].toLowerCase(),
        painted[variable]!.toLowerCase(),
        `${id}: swatch ${field} is not the stylesheet's ${variable}`,
      )
  }
})

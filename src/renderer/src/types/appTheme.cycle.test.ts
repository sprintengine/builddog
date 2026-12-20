import { expect, test } from 'vitest'

import { nextThemeInCycle } from '../../../shared/app-theme'

const sides = { systemLightTheme: 'light', systemDarkTheme: 'dark' } as const

test('the theme key goes from System to light, to dark and back to System', () => {
  expect(nextThemeInCycle({ ...sides, theme: 'system' })).toBe('light')
  expect(nextThemeInCycle({ ...sides, theme: 'light' })).toBe('dark')
  expect(nextThemeInCycle({ ...sides, theme: 'dark' })).toBe('system')
})

test("an extension's theme, whose scheme is not known here, goes on to System", () => {
  expect(nextThemeInCycle({ ...sides, theme: 'ext.acme.midnight' })).toBe('system')
})

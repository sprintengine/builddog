// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { extensionsDouble, resetExtensionsDouble } from '../studio/extensions.double'
import { normalizeSystemTheme } from '../../../shared/app-theme'
import { readyServedThemes, setServedThemes } from './servedThemes'
import { paintFor, rememberPaints, THEME_PAINT_KEY } from './themePaint'

vi.mock('../studio/extensions', () => import('../studio/extensions.double'))

const HARBOUR = 'ext.harbour-theme.harbour' as const
const colors = {
  bgApp: '#101820',
  bgSurface: '#142028',
  bgSurfaceRaised: '#1a2834',
  textStrong: '#e8eef2',
  textDefault: '#c4d0d8',
  textMuted: '#94a4b0',
  accent: '#e8a44c',
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  resetExtensionsDouble()
  window.localStorage.clear()
})
afterEach(() => setServedThemes([]))

function serveHarbour(answer: () => Promise<unknown>) {
  extensionsDouble.extensionContent = answer as typeof extensionsDouble.extensionContent
  setServedThemes([
    { extensionId: 'harbour-theme', themes: [{ id: 'harbour', name: 'Harbour', path: 'themes/harbour.json' }] },
  ])
}

test('a served theme is listed and painted with its colours, completed from the seven', async () => {
  serveHarbour(async () => ({ kind: 'theme', scheme: 'dark', colors }))
  await settle()
  expect(readyServedThemes().map((theme) => theme.name)).toEqual(['Harbour'])
  const paint = paintFor(HARBOUR)
  expect(paint.scheme).toBe('dark')
  expect(paint.vars['--bg-app']).toBe('#101820')
  expect(paint.vars['--accent-primary']).toBe('#e8a44c')
  expect(paint.vars['--border-default']).toBeDefined()
})

test('a theme that fails the check in the window is not listed', async () => {
  serveHarbour(async () => ({ kind: 'theme', scheme: 'dark', colors: { ...colors, accent: 'url(x)' } }))
  await settle()
  expect(readyServedThemes()).toEqual([])
})

test('before the server answers, the stored copy is painted', async () => {
  const stored = { theme: HARBOUR, scheme: 'dark' as const, vars: { '--bg-app': '#101820' } }
  rememberPaints([[HARBOUR, stored]])
  serveHarbour(() => new Promise(() => {}))
  expect(paintFor(HARBOUR)).toEqual(stored)
})

test("once the server answers without the theme, the base for the stored copy's scheme is painted", async () => {
  rememberPaints([[HARBOUR, { theme: HARBOUR, scheme: 'light', vars: { '--bg-app': '#ffffff' } }]])
  setServedThemes([])
  expect(paintFor(HARBOUR)).toEqual({ theme: 'light', scheme: 'light', vars: {} })
})

test('a stored copy that fails the check is not painted', () => {
  window.localStorage.setItem(
    THEME_PAINT_KEY,
    JSON.stringify({ [HARBOUR]: { theme: HARBOUR, scheme: 'dark', vars: { '--bg-app': 'url(x)' } } }),
  )
  serveHarbour(() => new Promise(() => {}))
  expect(paintFor(HARBOUR)).toEqual({ theme: 'dark', scheme: 'dark', vars: {} })
})

test("either side of System keeps an extension's theme", () => {
  expect(normalizeSystemTheme(HARBOUR, 'light')).toBe(HARBOUR)
  expect(normalizeSystemTheme(HARBOUR, 'dark')).toBe(HARBOUR)
})

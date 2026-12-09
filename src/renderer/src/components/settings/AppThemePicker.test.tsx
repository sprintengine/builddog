// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import { APP_THEMES } from '../../../../shared/app-theme'
import { extensionsDouble } from '../../studio/extensions.double'
import { setServedThemes } from '../../utils/servedThemes'
import AppThemePicker from './AppThemePicker'

vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))

test("a swatch's accent dot sits in a different corner from the scheme glyph", () => {
  const theme = APP_THEMES.find((entry) => entry.swatches)!
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<AppThemePicker value={theme.id} onChange={() => {}} />)
  const accent = [...host.querySelectorAll<HTMLElement>('span[style]')].find(
    (span) => span.className.includes('absolute') && span.style.backgroundColor !== '',
  )!
  expect(accent).toBeDefined()
  // The scheme glyph owns the lower right; the dot under it was hidden.
  expect(accent.className).not.toMatch(/\bbottom-/)
  expect(accent.className).toMatch(/\btop-2\b/)
})

test("an extension's theme sits among BuildDog's own, as a tile like theirs", async () => {
  extensionsDouble.extensionContent = (async () => ({
    kind: 'theme',
    scheme: 'dark',
    colors: {
      bgApp: '#101820',
      bgSurface: '#142028',
      bgSurfaceRaised: '#1a2834',
      textStrong: '#e8eef2',
      textDefault: '#c4d0d8',
      textMuted: '#94a4b0',
      accent: '#e8a44c',
    },
  })) as typeof extensionsDouble.extensionContent
  setServedThemes([
    { extensionId: 'harbour-theme', themes: [{ id: 'harbour', name: 'Harbour', path: 'themes/harbour.json' }] },
  ])
  await new Promise((resolve) => setTimeout(resolve, 0))
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<AppThemePicker value="ext.harbour-theme.harbour" onChange={() => {}} />)
  const radios = [...host.querySelectorAll('[role="radio"]')]
  expect(radios).toHaveLength(APP_THEMES.length + 1)
  const harbour = radios.at(-1)!
  expect(harbour.textContent).toBe('Harbour')
  expect(harbour.getAttribute('aria-checked')).toBe('true')
  // The same tile as a built-in dark theme: only the colours and the name differ.
  const shape = (radio: Element) =>
    [radio, ...radio.querySelectorAll('*')].map((node) => `${node.tagName}.${node.getAttribute('class') ?? ''}`)
  const selectedDark = document.createElement('div')
  selectedDark.innerHTML = renderToStaticMarkup(<AppThemePicker value="dark" onChange={() => {}} />)
  const dark = [...selectedDark.querySelectorAll('[role="radio"]')].find((radio) => radio.textContent === 'Dark')!
  expect(shape(harbour)).toEqual(shape(dark))
  setServedThemes([])
})

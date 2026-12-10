import { useMemo } from 'react'

import { APP_THEMES, type AppTheme, type ColorScheme, type ThemeSwatches } from '../../../../shared/app-theme'
import { useServedPickerThemes } from '../settings/AppThemePicker'

// The themes that the look step of first-run setup offers: the same list that
// Settings ▸ Appearance draws (the built-in themes, then the ones that the
// window's server serves for extensions), with BuildDog's own themes first.

export type SetupTheme = { id: AppTheme; label: string; scheme?: ColorScheme; swatches?: ThemeSwatches }

/** The brand's own themes lead the grid, in the order that the list gives them. */
export function orderSetupThemes<T extends { id: string }>(themes: readonly T[]): T[] {
  const brand = themes.filter((theme) => theme.id.startsWith('builddog'))
  return [...brand, ...themes.filter((theme) => !brand.includes(theme))]
}

export function useSetupThemes(): SetupTheme[] {
  const served = useServedPickerThemes()
  return useMemo(() => orderSetupThemes<SetupTheme>([...APP_THEMES, ...served]), [served])
}

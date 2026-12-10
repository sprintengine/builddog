import type React from 'react'

import type { ThemeSwatches } from '../../../../../shared/app-theme'
import { copy } from '../../../../../shared/copy'
import { useResolvedTheme } from '../../../hooks/useAppTheme'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SetupPick } from '../parts'
import { useSetupThemes, type SetupTheme } from '../setupThemes'
import type { SetupStep } from '../setupStep'
import './look.css'

// The look step: every theme as a small picture of itself, in its own
// colours, over its name. A pick applies at once, as it does in Settings ▸
// Appearance, and the orange side shows a small window of the app in the
// theme that is picked. Setup itself keeps the brand's colours whatever the
// theme is, so the small window is where the change shows.

const words = copy.setup.look

/** A theme's own colours as variables, for the swatch and the small window to paint with. */
function swatchStyle(swatches: ThemeSwatches): React.CSSProperties {
  return {
    '--look-bg': swatches.bgApp,
    '--look-surface': swatches.bgSurface,
    '--look-ink': swatches.textStrong,
    '--look-accent': swatches.accent,
  } as React.CSSProperties
}

function swatchesOf(themes: readonly SetupTheme[], id: string): ThemeSwatches | undefined {
  return themes.find((theme) => theme.id === id)?.swatches
}

function ThemeSwatch({ theme, themes }: { theme: SetupTheme; themes: readonly SetupTheme[] }) {
  const appearance = useWorkspaceStore((s) => s.appSettings.appearance)
  // Match system has no colours of its own: it is the light theme and the
  // dark theme that it switches between, cut on the diagonal.
  if (!theme.swatches) {
    const light = swatchesOf(themes, appearance.systemLightTheme)
    const dark = swatchesOf(themes, appearance.systemDarkTheme)
    return (
      <span
        aria-hidden="true"
        className="setup-look-swatch"
        data-split=""
        style={
          {
            ...(light ? swatchStyle(light) : {}),
            '--look-bg-dark': dark?.bgApp,
          } as React.CSSProperties
        }
      >
        <i />
        <i />
      </span>
    )
  }
  return (
    <span aria-hidden="true" className="setup-look-swatch" style={swatchStyle(theme.swatches)}>
      <i />
      <i />
      <b />
    </span>
  )
}

function LookBody() {
  const theme = useWorkspaceStore((s) => s.appSettings.appearance.theme)
  const setTheme = useWorkspaceStore((s) => s.setAppearanceTheme)
  const themes = useSetupThemes()
  return (
    <div className="setup-look">
      <SetupPick
        ariaLabel={words.themes}
        value={theme}
        onChange={setTheme}
        options={themes.map((option) => ({
          value: option.id,
          title: option.label,
          picture: <ThemeSwatch theme={option} themes={themes} />,
        }))}
      />
    </div>
  )
}

/** The small window on the orange side: a rail, a chat with one message of yours, and a composer. */
function LookPreview() {
  const resolved = useResolvedTheme()
  const themes = useSetupThemes()
  const swatches = swatchesOf(themes, resolved)
  return (
    <div aria-hidden="true" className="setup-look-preview" style={swatches ? swatchStyle(swatches) : undefined}>
      <span className="setup-look-preview-rail">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="setup-look-preview-chat">
        <b />
        <i />
        <i />
        <i />
        <em />
      </span>
    </div>
  )
}

export const step: SetupStep = { words: copy.setup.look, Body: LookBody, Aside: LookPreview }

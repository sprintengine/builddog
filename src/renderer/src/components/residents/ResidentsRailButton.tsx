import type { JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { shownResidentDesktops, useResidentDesktops } from '../../studio/residents'
import { DogGlyph } from '../dog/DogGlyph'
import { IconButton, Tooltip } from '../ui'

// The place under Extensions on the app rail. While the person has long-lived
// agents turned on, one glyph opens the page that lists them.
export function ResidentsRailButton({
  active,
  onOpen,
}: {
  /** Their page is the one that shows. */
  active: boolean
  onOpen: () => void
}): JSX.Element | null {
  // A paired desktop with none yet is not enough. This desktop's own switch is,
  // since the page is where the first one is made.
  const on = shownResidentDesktops(useResidentDesktops()).some(
    ({ name, snapshot }) => name === null || snapshot.residents.length > 0,
  )
  if (!on) return null
  return (
    <Tooltip content={copy.residents.dogBots} placement="right" wrapperClassName="flex">
      <IconButton
        size="lg"
        pressed={active}
        aria-pressed={active}
        aria-label={copy.residents.dogBots}
        onClick={onOpen}
        className="app-no-drag"
      >
        <DogGlyph className="icon-lg" />
      </IconButton>
    </Tooltip>
  )
}

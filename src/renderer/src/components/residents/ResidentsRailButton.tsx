import type { JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { shownResidentDesktops, useResidentDesktops, useResidentHome } from '../../studio/residents'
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
  // Where new ones are made the switch is enough, since the page is where the
  // first one is made. This desktop's own switch is too: the person turned it
  // on here, and the page says so when the home machine is away. Any other
  // desktop needs to have one.
  const ready = useResidentHome().state === 'ready'
  const some = shownResidentDesktops(useResidentDesktops()).some(
    ({ name, snapshot }) => name === null || snapshot.residents.length > 0,
  )
  const on = ready || some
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

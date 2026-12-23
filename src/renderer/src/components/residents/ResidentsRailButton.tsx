import type { JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { shownResidentDesktops, useResidentDesktops } from '../../studio/residents'
import { DogGlyph } from '../dog/DogGlyph'
import { DogSidebarButton, useDogOffered } from '../dog/DogSidebarButton'
import { IconButton, Tooltip } from '../ui'

// The place under Extensions on the app rail. While the person has agents
// turned on, one glyph opens the page that lists them, with Dog first while he
// is on. With only Dog on it is his own button, exactly as it was, and with
// neither it is nothing.
export function ResidentsRailButton({
  active,
  onOpen,
  onSelectDog,
}: {
  /** The Agents page is the one that shows. */
  active: boolean
  onOpen: () => void
  onSelectDog: (layerId: string) => void
}): JSX.Element {
  // A paired desktop with none yet does not take Dog's button away. This
  // desktop's own switch does, since the page is where the first one is made.
  const on = shownResidentDesktops(useResidentDesktops()).some(
    ({ name, snapshot }) => name === null || snapshot.residents.length > 0,
  )
  return on ? <AgentsGlyph active={active} onOpen={onOpen} /> : <DogSidebarButton onSelect={onSelectDog} />
}

function AgentsGlyph({ active, onOpen }: { active: boolean; onOpen: () => void }): JSX.Element {
  // His own button is not here to tell his BuildDog about his switch.
  useDogOffered()
  return (
    <Tooltip content={copy.residents.agents} placement="right" wrapperClassName="flex">
      <IconButton
        size="lg"
        pressed={active}
        aria-pressed={active}
        aria-label={copy.residents.agents}
        onClick={onOpen}
        className="app-no-drag"
      >
        <DogGlyph className="icon-lg" />
      </IconButton>
    </Tooltip>
  )
}

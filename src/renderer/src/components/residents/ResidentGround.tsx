import type { JSX, ReactNode } from 'react'

import { residentPainting } from '../../../../shared/residents'
import { useShowsPainting } from './paintingOnScreen'

/** The painting that an agent's page stands on, at night under a dark theme (assets/residents.css). */
export function ResidentGround({ painting, children }: { painting: string; children: ReactNode }): JSX.Element {
  useShowsPainting()
  return (
    <div data-resident-ground={residentPainting(painting)} className="relative flex h-full min-h-0 flex-col">
      {children}
    </div>
  )
}

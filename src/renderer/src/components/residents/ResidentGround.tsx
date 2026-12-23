import type { JSX, ReactNode } from 'react'

import { residentPainting } from '../../../../shared/residents'

/** The painting that an agent's page stands on, the same under every theme (assets/residents.css). */
export function ResidentGround({ painting, children }: { painting: string; children: ReactNode }): JSX.Element {
  return (
    <div data-resident-ground={residentPainting(painting)} className="relative flex h-full min-h-0 flex-col">
      {children}
    </div>
  )
}

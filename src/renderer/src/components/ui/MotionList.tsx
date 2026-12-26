import React, { useRef, type JSX } from 'react'

import { rowKeys, useListMotion } from './motion'

/**
 * A plain box of keyed rows that arrive, leave and make room as
 * `useListMotion` plays it. For a list with no card of its own: a
 * `SettingCard as="ul"` moves its rows by itself.
 */
export function MotionList({ children, ...box }: React.ComponentPropsWithoutRef<'div'>): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useListMotion(ref, rowKeys(children))
  return (
    <div {...box} ref={ref}>
      {children}
    </div>
  )
}

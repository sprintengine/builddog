import type { JSX } from 'react'

/**
 * The one tick of a menu, and the same space where there is none, so that the
 * rows do not move as the choice does. `MenuItem` (`checked`) and `MenuOption`
 * draw it themselves; a host passes it only to a row that is neither, such as a
 * flyout that holds the choice. Decorative: the row states `aria-checked`.
 */
export function MenuTick({ on, className }: { on: boolean; className?: string }): JSX.Element {
  return (
    <span
      data-menu-tick={on ? 'on' : 'off'}
      aria-hidden="true"
      className={`flex size-icon-xs shrink-0 items-center justify-center text-[color:var(--accent-primary)] ${className ?? ''}`}
    >
      {on ? (
        <svg viewBox="0 0 16 16" fill="none" className="size-full">
          <path
            d="M3.5 8.5l3 3 6-7"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  )
}

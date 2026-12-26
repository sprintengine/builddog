import React from 'react'

export type SkeletonProps = {
  /** Tailwind utilities for size, shape, and surface (e.g. `h-3 w-20 rounded`). */
  className?: string
  /**
   * Inline style hatch for one-off width / height when a Tailwind class is
   * unavailable (e.g. percentages with arbitrary values). Prefer `className`.
   */
  style?: React.CSSProperties
}

/**
 * Hairline shimmer block. Animation comes from the shared `.skeleton-shimmer`
 * keyframe in `index.css`, and so does the block's own fill, which is all that
 * shows under reduced motion. A caller on an unusual ground may name another.
 */
export function Skeleton({ className, style }: SkeletonProps) {
  return <div aria-hidden="true" className={`skeleton-shimmer ${className ?? ''}`} style={style} />
}

export type SkeletonRowsProps = {
  /** How many rows to draw. Defaults to 4. */
  count?: number
  /** A second, shorter line under the first, as a two-line row has. */
  twoLine?: boolean
  /** A square before the lines, where the row has a logo or an icon. */
  leading?: boolean
  /** What is being read, for a screen reader. Nothing else says it. */
  label: string
  className?: string
}

// Lengths that do not line up, so that the block reads as rows of words.
const FIRST_LINE = ['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5']
const SECOND_LINE = ['w-3/5', 'w-2/3', 'w-1/2', 'w-3/4']

/**
 * The first read of a list whose rows have a known shape. For a refresh, keep
 * the rows that are there. It waits a moment before it shows, as `LoadingLine`
 * does.
 */
export function SkeletonRows({ count = 4, twoLine = false, leading = false, label, className }: SkeletonRowsProps) {
  return (
    <div role="status" aria-label={label} className={`loading-delay flex flex-col ${className ?? ''}`}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-3">
          {leading ? <Skeleton className="size-icon-lg shrink-0 rounded-sm" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={`h-3 rounded-xs ${FIRST_LINE[index % FIRST_LINE.length]}`} />
            {twoLine ? <Skeleton className={`h-2.5 rounded-xs ${SECOND_LINE[index % SECOND_LINE.length]}`} /> : null}
          </div>
        </div>
      ))}
    </div>
  )
}

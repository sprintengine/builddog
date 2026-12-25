import React from 'react'

import { formatDiffCount } from '../../utils/diffCount'

// DiffStatPill — how much a checkout has changed, as one small split pill: the
// added half in the diff green on its wash, the removed half in the diff red on
// its wash, touching, under one pill corner (design-system/components/diff-stat-pill).
//
// The inks and washes are the diff channel's own (`--diff-added` /
// `--diff-removed` over `--tone-good-soft` / `--tone-error-soft`), the pair the
// diff viewer already draws its lines in, so a theme that tunes its diff
// colours moves this pill with its diffs rather than with its status tones.
//
// A half with nothing to say is not drawn: no "+0", no "−0". Nothing to say at
// all draws nothing — a clean checkout is not a zero worth a pill. A chat's
// runs of steps are the exception (`bothHalves`): each run that edited a file
// wears the pill, and one that only added lines still says "−0", so the pills
// down a chat keep one shape and the added half never stands for the whole.

const SHELL =
  'inline-flex h-control-xs shrink-0 items-stretch overflow-hidden whitespace-nowrap ' +
  'rounded-[var(--sem-radius-pill)] font-mono text-micro font-semibold leading-none tabular-nums'
const HALF = 'flex items-center px-1.5'

export function DiffStatPill({
  added,
  removed,
  ariaLabel,
  bothHalves = false,
  className = '',
}: {
  /** What the added half counts (the caller's unit: files or lines). */
  added: number
  /** What the removed half counts. */
  removed: number
  /** The counts in words, which the halves cannot be: "3 files added, 2 removed". */
  ariaLabel: string
  /** Draw both halves, a zero included. The caller has already decided that there is a change to show. */
  bothHalves?: boolean
  className?: string
}): React.JSX.Element | null {
  if (!bothHalves && added <= 0 && removed <= 0) return null
  return (
    <span role="img" aria-label={ariaLabel} data-diff-stat-pill="" className={`${SHELL} ${className}`}>
      {bothHalves || added > 0 ? (
        <span className={`${HALF} bg-[color:var(--tone-good-soft)] text-[color:var(--diff-added)]`}>
          +{formatDiffCount(added)}
        </span>
      ) : null}
      {bothHalves || removed > 0 ? (
        <span className={`${HALF} bg-[color:var(--tone-error-soft)] text-[color:var(--diff-removed)]`}>
          −{formatDiffCount(removed)}
        </span>
      ) : null}
    </span>
  )
}

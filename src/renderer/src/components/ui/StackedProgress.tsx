import type { CSSProperties, JSX } from 'react'

import { copy } from '../../../../shared/copy'

// StackedProgress — how a body of work splits across its stages, as one bar
// (design-system/components/stacked-progress): done, in review, in progress
// and remaining, always in that order. A display, never a control.
//
// Two shapes of the same bar. By default each stage is one segment as wide as
// its count, in the lifecycle's tones, so the bar agrees with the lane glyphs
// it summarises. `cells` draws one segment per item instead, for a handful of
// things a person counts (the agents of a workflow). `ink` replaces the tones
// with one identity colour at falling strength, for a surface whose identity
// has a colour of its own (the workflow's sand), and `live` lets the
// in-progress share breathe while the work runs.

export type StackedProgressCounts = {
  done: number
  review?: number
  progress?: number
  remaining?: number
}

type Stage = 'done' | 'review' | 'progress' | 'remaining'
const STAGES: readonly Stage[] = ['done', 'review', 'progress', 'remaining']
const words = copy.ui.stackedProgress

const TONE: Record<Stage, string> = {
  done: 'var(--tone-good)',
  review: 'var(--tone-warn)',
  progress: 'var(--accent-primary)',
  remaining: 'var(--border-default)',
}

function inked(stage: Stage, ink: string): string {
  if (stage === 'done') return ink
  // not-copy: a CSS colour value, which the browser reads and no person does.
  if (stage === 'review') return `color-mix(in srgb, ${ink} 70%, transparent)`
  // not-copy: a CSS colour value, which the browser reads and no person does.
  if (stage === 'progress') return `color-mix(in srgb, ${ink} 45%, transparent)`
  return TONE.remaining
}

const whole = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0

/** The counts in words, every stage that holds something: "3 done, 2 in review". */
export function stackedProgressText(counts: StackedProgressCounts): string {
  const parts = STAGES.filter((stage) => whole(counts[stage]) > 0).map((stage) => words[stage](whole(counts[stage])))
  return parts.length ? parts.join(', ') : words.nothing
}

export function StackedProgress({
  counts,
  cells = false,
  ink,
  live = false,
  label,
  decorative = false,
  className = '',
  data,
}: {
  counts: StackedProgressCounts
  /** One segment per item rather than one per stage. */
  cells?: boolean
  /** One identity colour (a CSS colour) in place of the lifecycle tones. */
  ink?: string
  /** The in-progress share breathes while the work runs. */
  live?: boolean
  /** The bar's accessible name. */
  label?: string
  /** The same counts stand beside the bar in words: hide it so they are not read twice. */
  decorative?: boolean
  className?: string
  /** `data-*` attributes for the caller's own queries and tests. */
  data?: Record<`data-${string}`, string | undefined>
}): JSX.Element | null {
  const amounts = STAGES.map((stage) => [stage, whole(counts[stage])] as const)
  const total = amounts.reduce((sum, [, amount]) => sum + amount, 0)
  if (total === 0) return null
  const segments: Array<{ stage: Stage; share: number }> = cells
    ? amounts.flatMap(([stage, amount]) => Array.from({ length: amount }, () => ({ stage, share: 1 })))
    : amounts.filter(([, amount]) => amount > 0).map(([stage, amount]) => ({ stage, share: amount }))
  return (
    <div
      {...data}
      data-stacked-progress={cells ? 'cells' : 'stages'}
      {...(decorative
        ? { 'aria-hidden': true }
        : {
            role: 'progressbar',
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': total,
            'aria-valuenow': whole(counts.done),
            'aria-valuetext': stackedProgressText(counts),
          })}
      className={`flex h-1 gap-0.5 ${className}`}
    >
      {segments.map(({ stage, share }, index) => {
        const style: CSSProperties = {
          flexGrow: share,
          flexShrink: 1,
          flexBasis: 0,
          background: ink ? inked(stage, ink) : TONE[stage],
        }
        return (
          <i
            key={index}
            data-stage={stage}
            className={[
              'min-w-0',
              cells ? 'rounded-[var(--radius-xs)]' : 'rounded-full',
              live && stage === 'progress' ? 'stacked-progress-pulse' : '',
            ].join(' ')}
            style={style}
          />
        )
      })}
    </div>
  )
}

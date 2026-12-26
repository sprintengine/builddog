import React from 'react'

import { copy } from '../../../../shared/copy'
import type { FrameStatsSummary } from '../../utils/diagnostics/frameStatsStore'
import type { LongTaskSummary } from '../../utils/diagnostics/longTaskStore'
import { PAUSES_WINDOW_MS, seconds, speedSummary } from '../../utils/diagnostics/tabSummaries'
import { Section, Tile, Tiles, Verdict } from './diagnosticsParts'
import { Sparkline } from './Sparkline'

const words = copy.diagnostics.diagnosticsSpeed

/** The chart reaches three missed frames, so that a millisecond of jitter is not drawn as a stutter. */
const FRAME_REACH_MS = [0, 66] as const

/** Whether the window keeps up: how smoothly it draws, and whether it ever stopped answering. */
export function DiagnosticsSpeed({
  frames,
  pauses,
  watchedMs,
  durations,
}: {
  frames: FrameStatsSummary
  pauses: LongTaskSummary
  /** How long pauses have been watched for. */
  watchedMs: number
  durations: number[]
}) {
  const summary = speedSummary(frames, pauses, watchedMs)
  const lately = watchedMs >= PAUSES_WINDOW_MS ? words.lastMinute : words.sinceOpened
  return (
    <>
      <Verdict {...summary} />
      <Tiles>
        <Tile
          label={words.picturesASecond}
          value={frames.fps === null ? '—' : String(frames.fps)}
          note={words.whatIsSmooth}
        />
        <Tile label={words.slowPictures} value={`${frames.longFramePercent}%`} note={words.lately} />
        <Tile label={words.pauses} value={String(pauses.count)} note={lately} />
        <Tile
          label={words.longestPause}
          value={pauses.maxMs === null ? words.none : seconds(pauses.maxMs)}
          note={lately}
        />
      </Tiles>
      <Section title={words.eachPicture}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-[color:var(--text-muted)]">
          <Sparkline
            values={durations}
            reach={FRAME_REACH_MS}
            title={words.eachPicture}
            width={220}
            height={28}
            className="text-[color:var(--accent-primary)]"
          />
          <span>{words.howToReadIt}</span>
        </div>
      </Section>
    </>
  )
}

import type { JSX } from 'react'

import type { ResidentRoutine, ResidentSchedule } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { formatRunTimes } from '../workspace/agentComposer/schedule/scheduleEditor'
import { readSchedule } from '../workspace/agentComposer/schedule/SchedulePicker'

// When a routine runs and how it stands, in words: for a dog bot's routines and
// for a project's.

const words = copy.residents

/** When a routine runs, in words. */
export function scheduleWords(schedule: ResidentSchedule): string {
  const read = readSchedule(schedule.cron, schedule.timezone, Date.now())
  return read.ok ? read.words : schedule.cron
}

/** What a routine is doing beyond its schedule: paused, a last run that failed, waiting for its turn, or when it runs next. */
export function RoutineNote({
  routine,
}: {
  routine: Pick<ResidentRoutine, 'pausedAt' | 'lastRun' | 'nextAt' | 'schedule'> & { waiting?: true }
}): JSX.Element | null {
  const { pausedAt, lastRun, nextAt, schedule } = routine
  // A pause is said first, or pausing one that failed would seem to do nothing.
  if (pausedAt === null && lastRun && !lastRun.ok)
    return (
      <span className="block text-meta text-[color:var(--tone-error)]">
        {lastRun.message ? words.lastRunFailed(lastRun.message) : words.lastRunFailedPlain}
      </span>
    )
  const note =
    pausedAt !== null
      ? words.paused
      : routine.waiting
        ? copy.projects.routines.waiting
        : nextAt !== null
          ? words.next(formatRunTimes([nextAt], schedule.timezone, Date.now())[0] ?? '')
          : null
  return note ? <span className="block truncate text-meta text-[color:var(--text-muted)]">{note}</span> : null
}

import type { ResidentRoutine } from "../../../../packages/studio-protocol/src/public";
import { describeCronSchedule, parseCronSchedule } from "../../../../src/shared/cron";
import { copy } from "../../../../src/shared/copy";

// The line under a routine's title. Pure, so the regression suite reads it.

const words = copy.phone.residents.routines;

/** When it runs, and then what matters most of it now: that it failed, that it is paused, or when it is next. */
export function routineLine(
  routine: Pick<ResidentRoutine, "schedule" | "pausedAt" | "lastRun">,
  next: string | null,
): string {
  const parsed = parseCronSchedule(routine.schedule.cron);
  const when = parsed.ok ? describeCronSchedule(parsed.schedule) : routine.schedule.cron;
  if (routine.pausedAt !== null) return words.paused(when);
  if (routine.lastRun && !routine.lastRun.ok)
    return routine.lastRun.message ? words.lastFailed(routine.lastRun.message) : words.lastFailedNoReason;
  return next ? words.next(when, next) : when;
}

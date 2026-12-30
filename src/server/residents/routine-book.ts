import type { ResidentRoutine, ResidentSchedule } from '../../../packages/studio-protocol/src/public'
import { errorMessage } from '../../shared/errors'
import { residentRoutineMessage } from '../../shared/residents'
import { schedulesRefusal } from '../policy/schedules-policy'
import { checkRoutineSchedule, createRoutineTimer, nextRoutineRun, type RoutineTimerClock } from './routine-schedule'

// What every keeper of routines does the same way, a long-lived agent's
// (residents-service.ts) and a project's (projects/project-routines.ts): when
// one is due, one run for all the times that passed, and the change of one.
// Where the routines are kept, and how a message reaches the chat, is the
// keeper's.

/** A routine as its keeper has it. `nextAt` moves on only once a run has ended, so one that a quit cut short is still due. */
export type KeptRoutine = Omit<ResidentRoutine, 'residentId'>

/**
 * Give the routines their times as their keeper starts. One that has none
 * counts from now. While the machine's policy lets nothing run at a set time,
 * none has one: as with a pause, the times that pass meanwhile are not made up.
 * True when something changed, and is to be written.
 */
export function settleRoutineTimes(routines: readonly KeptRoutine[], now: number): boolean {
  const off = schedulesRefusal() !== null
  let moved = false
  for (const routine of routines) {
    const nextAt = off
      ? null
      : routine.pausedAt === null
        ? (routine.nextAt ?? nextRoutineRun(routine.schedule, now))
        : null
    if (nextAt !== routine.nextAt) moved = true
    routine.nextAt = nextAt
  }
  return moved
}

type RoutineBookDeps<R extends KeptRoutine> = {
  clock: RoutineTimerClock
  /** The routines themselves, which are changed in place. */
  routines(): readonly R[]
  /** Whether what is due may run now. */
  isOn(): boolean
  /** Whether the timer may be set. */
  keepsTime(): boolean
  closed(): boolean
  /**
   * Put a message in the routine's chat. Null once it is there, or why not;
   * undefined when it is no longer wanted by then, which `messageNow` says.
   */
  deliver(routine: R, commandId: string, messageNow: () => string | undefined): Promise<string | null | undefined>
  /** Something about the routine is to be written, and told. */
  saved(routine: R): void
  /** Which ones run changed, and nothing to write. */
  changed(): void
}

export function createRoutineBook<R extends KeptRoutine>(deps: RoutineBookDeps<R>) {
  const { clock } = deps
  /** The routines whose run is on its way to the chat. */
  const running = new Set<string>()
  const byId = (id: string) => deps.routines().find((routine) => routine.id === id)
  const timer = createRoutineTimer(clock, runDue)

  function arm(): void {
    if (deps.keepsTime()) timer.arm(deps.routines().map((routine) => (running.has(routine.id) ? null : routine.nextAt)))
  }

  function runDue(): void {
    if (!deps.isOn() || schedulesRefusal()) return
    const now = clock.now()
    for (const routine of deps.routines())
      if (routine.nextAt !== null && routine.nextAt <= now && !running.has(routine.id))
        // The id names the time that was due. A run that a quit cut short is
        // sent again under the same id, and the chat takes it once.
        void run(routine, `routine:${routine.id}:${routine.nextAt}`, false)
    arm()
    deps.changed()
  }

  /** `asked`: a person asked for this run, so that a pause does not hold it. */
  async function run(routine: R, commandId: string, asked: boolean): Promise<void> {
    running.add(routine.id)
    const at = clock.now()
    const due = routine.nextAt
    const problem = await deps
      .deliver(routine, commandId, () => {
        const current = byId(routine.id)
        // A pause or another schedule takes away the time that was due, even
        // when the routine was resumed again before the chat was free.
        return current && (asked || (current.pausedAt === null && current.nextAt === due))
          ? residentRoutineMessage(current.title, current.prompt)
          : undefined
      })
      .catch(errorMessage)
    running.delete(routine.id)
    // A quit in the middle records nothing, so the run is still due at the next start.
    if (deps.closed()) return
    const current = byId(routine.id)
    // One that was no longer wanted did not run, and a new time of its own may have come meanwhile.
    if (current && problem !== undefined) {
      current.lastRun = { at, ok: problem === null, ...(problem === null ? {} : { message: problem }) }
      // Every time that passed until now is covered by this one run.
      const now = clock.now()
      if (current.nextAt !== null && current.nextAt <= now) current.nextAt = nextRoutineRun(current.schedule, now)
    }
    deps.saved(current ?? routine)
    arm()
  }

  return {
    arm,
    clear: timer.clear,
    runDue,
    run,
    isRunning: (id: string): boolean => running.has(id),
    /** A routine as a client is told of it. While its run is on its way, the time that it is due next is the one after. */
    view(routine: R): R {
      const { nextAt } = routine
      const next = running.has(routine.id) && nextAt !== null ? nextRoutineRun(routine.schedule, clock.now()) : nextAt
      return { ...routine, nextAt: next }
    },
    /** What is new of a routine that is made or changed, or why its schedule cannot be one, in words. The keeper writes it. */
    choose(
      known: R | null,
      chosen: { title: string; prompt: string; schedule: ResidentSchedule },
    ):
      | { ok: true; fields: Pick<KeptRoutine, 'title' | 'prompt' | 'schedule' | 'nextAt'> }
      | { ok: false; message: string } {
      const checked = checkRoutineSchedule(chosen.schedule, clock.now())
      if (!checked.ok) return checked
      const { title, prompt } = chosen
      const same =
        known?.schedule.cron === checked.schedule.cron && known.schedule.timezone === checked.schedule.timezone
      const nextAt = known && (same || known.pausedAt !== null) ? known.nextAt : checked.nextAt
      return { ok: true, fields: { title, prompt, schedule: checked.schedule, nextAt } }
    },
    /** Pause a routine or resume it. The times that passed meanwhile are not made up. */
    pause(routine: R, paused: boolean): void {
      if (paused === (routine.pausedAt !== null)) return
      const now = clock.now()
      routine.pausedAt = paused ? now : null
      routine.nextAt = paused ? null : nextRoutineRun(routine.schedule, now)
      deps.saved(routine)
      arm()
    },
  }
}

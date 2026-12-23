import React from 'react'

import { CheckIcon, ScheduleGlyph } from '../../../AppIcons'
import {
  CloseGlyph,
  Input,
  MENU_DIVIDER_CLASS,
  MenuItem,
  MenuOption,
  PrimaryButton,
  SegmentedControl,
  SlidingMenuRow,
  type SlidingMenuPage,
} from '../../../ui'
import { MENU_GROUP_LABEL_CLASS } from '../../../ui/menuClasses'
import { describeCronSchedule, parseCronSchedule } from '../../../../../../shared/cron'
import { useRelativeNow } from '../../../../hooks/useRelativeNow'
import { readPickedSchedule } from './SchedulePicker'
import { readRecentSchedules } from './recentSchedules'
import { editorStateFromCron } from './scheduleEditor'
import {
  dateFieldValue,
  defaultSendAt,
  laterSendTimes,
  laterTimeHint,
  minutesOfDay,
  sendTimeFromNow,
  sendTimeWords,
  withDay,
  withMinutesOfDay,
} from './sendTime'
import { TimeField } from './TimeField'
import { copy } from '../../../../../../shared/copy'

// Schedule on the composer's "+" sliding menu (owner ruling 2026-12-03, "one
// sliding menu everywhere"). The row slides to a page of quick times, the
// schedules used last, and Custom…, which slides to a day, a time and a repeat
// with a Schedule button: the one page here that needs several values at once.
// A quick time or a recent schedule applies and closes the menu.
//
// The page sets WHEN; it does not send. In an open chat the time becomes the
// tag beside the "+" and the send button reads Schedule, as the old switch left
// it; in New chat the launch becomes a scheduled agent on that time or repeat
// and its tag says so. So whatever the page picks goes through exactly the
// state the tag's own editor writes, and nothing new reaches the server.

const words = copy.workspace.agentComposer.schedule.scheduleMenu

/** The Schedule page's id, and its Custom page's. */
export const SCHEDULE_PAGE = 'schedule'
export const SCHEDULE_CUSTOM_PAGE = 'schedule:custom'

/** What a pick on the pages hands back. */
export type SchedulePick = { kind: 'once'; at: number } | { kind: 'repeat'; cron: string } | { kind: 'limit-reset' }

export type ScheduleMenuModel = {
  /**
   * What is scheduled. `message`: the next message into an open chat, one time
   * only. `chat`: a New chat started later, as a scheduled agent, which may
   * also repeat.
   */
  target: 'message' | 'chat'
  /** Why the row cannot be opened now, said under it; null when it can. */
  disabled: string | null
  /**
   * The schedule in force, or null when the launch is not scheduled: `words`
   * on the row, and the page's matching row checked.
   */
  current: { words: string; once: number | null; cron: string | null; limitReset: boolean } | null
  /** "When my limit resets", where the chat's provider meters its use and has said when it resets. */
  limitResetAt?: number | null
  /** The zone a repeat is written in. */
  timezone: string
  onPick: (pick: SchedulePick) => void
  /** Stop scheduling; absent where it cannot stop (a scheduled agent being edited stays one). */
  onClear?: () => void
}

const glyph = (className = '') => (
  <ScheduleGlyph className={`${className}icon-sm shrink-0 text-[color:var(--text-muted)]`} />
)

/**
 * The "+" menu's Schedule row: it slides to the Schedule page and says the
 * schedule in force. While it cannot be picked it stays where it is and says
 * why under its name.
 */
export function ScheduleMenuRow({ model }: { model: ScheduleMenuModel }): React.JSX.Element {
  if (model.disabled !== null) {
    return (
      <MenuOption
        role="menuitemcheckbox"
        selected={model.current !== null}
        stacked
        disabled
        data-menu-item="true"
        data-composer-schedule="true"
        tabIndex={-1}
        icon={glyph('mt-0.5 ')}
      >
        <span className="block text-body font-medium">{copy.workspace.agentComposer.composerOptionsMenu.schedule}</span>
        <span className="block text-meta leading-snug text-[color:var(--text-subtle)]">{model.disabled}</span>
      </MenuOption>
    )
  }
  return (
    <SlidingMenuRow
      to={SCHEDULE_PAGE}
      icon={glyph()}
      hint={model.current ? <span className="block max-w-[150px] truncate">{model.current.words}</span> : undefined}
      data-composer-schedule="true"
    >
      {copy.workspace.agentComposer.composerOptionsMenu.schedule}
    </SlidingMenuRow>
  )
}

/** The Schedule page and its Custom page, by id; null for any other id. */
export function schedulePage(id: string, model: ScheduleMenuModel, close: () => void): SlidingMenuPage | null {
  if (model.disabled !== null) return null
  // A scheduled agent being edited (no way out) runs on a schedule already: its page is just Schedule.
  const title =
    model.target === 'message' ? words.sendThisMessageLater : model.onClear ? words.startThisChatLater : words.schedule
  if (id === SCHEDULE_PAGE)
    return {
      title,
      icon: <ScheduleGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />,
      content: <SchedulePageRows model={model} close={close} />,
    }
  if (id === SCHEDULE_CUSTOM_PAGE)
    return {
      title: words.customTime,
      icon: <ScheduleGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />,
      content: <CustomSchedule model={model} close={close} />,
    }
  return null
}

function Check({ on }: { on: boolean }) {
  return on ? <CheckIcon className="icon-xs shrink-0 text-[color:var(--accent-primary)]" /> : null
}

function SchedulePageRows({ model, close }: { model: ScheduleMenuModel; close: () => void }) {
  // The hints follow the clock while the page is open; a press reads it again,
  // so a page left open still lands each row on the time its words say.
  const now = useRelativeNow(30_000)
  const current = model.current
  const pick = (choice: SchedulePick) => {
    model.onPick(choice)
    close()
  }
  // A repeat is a scheduled agent's: a message into a chat goes once.
  const recents =
    model.target === 'chat'
      ? readRecentSchedules().flatMap((cron) => {
          const parsed = parseCronSchedule(cron)
          return parsed.ok ? [{ cron, words: describeCronSchedule(parsed.schedule) }] : []
        })
      : []
  const limitResetAt = model.limitResetAt ?? null
  return (
    <>
      {laterSendTimes(now).map((choice) => {
        const on = current !== null && !current.limitReset && current.once === choice.at
        return (
          <MenuItem
            key={choice.id}
            icon={glyph()}
            checked={on}
            selection="one-of"
            hint={laterTimeHint(choice.at, now)}
            trailing={<Check on={on} />}
            data-schedule-later={choice.id}
            onClick={() =>
              pick({
                kind: 'once',
                at: laterSendTimes(Date.now()).find((fresh) => fresh.id === choice.id)?.at ?? choice.at,
              })
            }
          >
            {choice.label}
          </MenuItem>
        )
      })}
      {model.target === 'message' && limitResetAt !== null ? (
        <MenuItem
          icon={glyph()}
          checked={current?.limitReset === true}
          selection="one-of"
          hint={laterTimeHint(limitResetAt, now)}
          trailing={<Check on={current?.limitReset === true} />}
          data-schedule-limit-reset="true"
          onClick={() => pick({ kind: 'limit-reset' })}
        >
          {words.whenMyLimitResets}
        </MenuItem>
      ) : null}
      {recents.length > 0 ? (
        <div role="group" aria-label={words.recent}>
          <div className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-1.5`}>{words.recent}</div>
          {recents.map((recent) => {
            const on = current !== null && current.once === null && current.cron === recent.cron
            return (
              <MenuItem
                key={recent.cron}
                icon={glyph()}
                checked={on}
                selection="one-of"
                trailing={<Check on={on} />}
                data-schedule-recent={recent.cron}
                onClick={() => pick({ kind: 'repeat', cron: recent.cron })}
              >
                {recent.words}
              </MenuItem>
            )
          })}
        </div>
      ) : null}
      <div className={MENU_DIVIDER_CLASS} role="separator" />
      <SlidingMenuRow to={SCHEDULE_CUSTOM_PAGE} icon={glyph()} data-schedule-custom="true">
        {words.custom}
      </SlidingMenuRow>
      {current && model.onClear ? (
        <MenuItem
          icon={<CloseGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />}
          data-schedule-clear="true"
          onClick={() => {
            model.onClear?.()
            close()
          }}
        >
          {words.dontSchedule}
        </MenuItem>
      ) : null}
    </>
  )
}

type Repeat = 'once' | 'daily' | 'weekdays' | 'weekly'

const REPEATS: { value: Repeat; label: string }[] = [
  { value: 'once', label: words.once },
  { value: 'daily', label: words.daily },
  { value: 'weekdays', label: words.weekdays },
  { value: 'weekly', label: words.weekly },
]

/** The cron a custom repeat at `at` writes: its time of day, and for Weekly its weekday. */
export function customRepeatCron(repeat: Exclude<Repeat, 'once'>, at: number): string {
  const date = new Date(at)
  const time = `${date.getMinutes()} ${date.getHours()}`
  if (repeat === 'daily') return `${time} * * *`
  if (repeat === 'weekdays') return `${time} * * 1-5`
  return `${time} * * ${date.getDay()}`
}

/**
 * Where the Custom page opens: on the schedule in force where it can say it
 * (one time, or every day, every weekday or one day a week at one time), else
 * on the next whole hour, once.
 */
export function customStart(current: ScheduleMenuModel['current'], now: number): { at: number; repeat: Repeat } {
  const fallback = { at: defaultSendAt(now), repeat: 'once' as const }
  if (!current) return fallback
  if (current.once !== null)
    return !current.limitReset && current.once > now ? { at: current.once, repeat: 'once' } : fallback
  if (current.cron === null) return fallback
  const state = editorStateFromCron(current.cron)
  if (state.times.length !== 1 || state.tab === 'cron' || state.tab === 'monthly') return fallback
  const at = withMinutesOfDay(fallback.at, state.times[0]!)
  if (state.tab === 'daily') return { at, repeat: 'daily' }
  const days = [...state.weekdays].sort((a, b) => a - b)
  if (days.join() === '1,2,3,4,5') return { at, repeat: 'weekdays' }
  if (days.length !== 1) return fallback
  // The next day that weekday falls on, so the Day field shows the one it repeats on.
  const date = new Date(at)
  date.setDate(date.getDate() + ((days[0]! - date.getDay() + 7) % 7))
  return { at: date.getTime(), repeat: 'weekly' }
}

/**
 * The Custom page: a day, a time and (for New chat) how it repeats, with a
 * readout of when it runs and a Schedule button. A message into a chat goes
 * once, so it has no repeat. Monthly and cron stay in the tag's own editor.
 */
function CustomSchedule({
  model,
  close,
  snooze = false,
}: {
  model: ScheduleMenuModel
  close: () => void
  /** The page picks when a chat wakes, not when something runs. */
  snooze?: boolean
}) {
  const now = useRelativeNow(30_000)
  const [start] = React.useState(() => customStart(model.current, Date.now()))
  const [at, setAt] = React.useState(start.at)
  const [repeat, setRepeat] = React.useState<Repeat>(model.target === 'chat' ? start.repeat : 'once')
  const pick: SchedulePick =
    repeat === 'once' ? { kind: 'once', at } : { kind: 'repeat', cron: customRepeatCron(repeat, at) }
  const read = readPickedSchedule(
    pick.kind === 'once' ? { cron: '', once: at } : { cron: pick.kind === 'repeat' ? pick.cron : '', once: null },
    model.timezone,
    now,
  )
  const showDay = repeat === 'once' || repeat === 'weekly'
  const field = (label: string, control: React.ReactNode) => (
    <div className="flex items-center gap-3">
      <span className="w-12 shrink-0 text-meta font-medium text-[color:var(--text-subtle)]">{label}</span>
      {control}
    </div>
  )
  return (
    <div className="flex flex-col gap-2 px-2.5 pb-2 pt-1" data-schedule-custom-page="true">
      {showDay
        ? field(
            words.day,
            <Input
              type="date"
              size="sm"
              fullWidth={false}
              value={dateFieldValue(at)}
              min={dateFieldValue(now)}
              onChange={(event) => {
                const next = withDay(at, event.currentTarget.value)
                if (next !== null) setAt(next)
              }}
              // A date field's arrows step its day, month and year: they are
              // its own, not the menu's walk through its rows.
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') event.stopPropagation()
              }}
              aria-label={words.day}
              data-sliding-menu-autofocus="true"
              className="tabular-nums"
            />,
          )
        : null}
      {field(
        words.time,
        <TimeField time={minutesOfDay(at)} onChange={(minutes) => setAt(withMinutesOfDay(at, minutes))} />,
      )}
      {model.target === 'chat'
        ? field(
            words.repeat,
            <SegmentedControl
              ariaLabel={words.repeat}
              size="sm"
              items={REPEATS}
              value={repeat}
              onChange={setRepeat}
              // The page is the menu's width: the four segments share what the label leaves.
              className="min-w-0 flex-1 [&>*]:flex-1 [&>*]:justify-center [&>*]:px-1"
            />,
          )
        : null}
      <div
        className="rounded-md bg-[color:var(--bg-well)] px-2.5 py-1.5"
        role="status"
        aria-live="polite"
        aria-label={snooze ? words.whenItWakes : words.whenItRuns}
      >
        {read.ok ? (
          <>
            <p className="text-body font-medium text-[color:var(--text-strong)]">
              {snooze ? sendTimeWords(at, now) : read.words}
            </p>
            <p className="text-meta tabular-nums text-[color:var(--text-subtle)]">
              {pick.kind === 'once' ? sendTimeFromNow(at, now) : words.next(read.next[0])}
            </p>
          </>
        ) : (
          <p className="text-body text-[color:var(--tone-error)]">{read.message}</p>
        )}
      </div>
      <div className="flex justify-end">
        <PrimaryButton
          size="sm"
          disabled={!read.ok}
          data-menu-item="true"
          data-schedule-commit="true"
          onClick={() => {
            model.onPick(pick)
            close()
          }}
        >
          {snooze ? words.snooze : words.schedule}
        </PrimaryButton>
      </div>
    </div>
  )
}

/** A chat's own wake time, on the Snooze page of its menu: the Custom page's day and time. */
export function SnoozeTimePage({ onPick }: { onPick: (wakeAt: number) => void }) {
  return (
    <CustomSchedule
      snooze
      model={{
        target: 'message',
        disabled: null,
        current: null,
        timezone: '',
        onPick: (pick) => {
          if (pick.kind === 'once') onPick(pick.at)
        },
      }}
      close={() => undefined}
    />
  )
}

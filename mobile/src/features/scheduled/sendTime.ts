// A single moment to run at, as the one-time picker writes it: the Once tab of
// a scheduled agent. Ported from the desktop's `schedule/sendTime.ts`, so
// Once offers the same quick times and opens on the same default; read and
// written in this phone's own zone, which is the zone the schedule is sent in.
//
// Two things differ, both because a phone has no date field: the day is
// stepped (`withDayOffset`) rather than typed, and the words are built from
// fixed English names rather than the locale's, as `formatRunTimes` builds
// them, so every engine draws them alike.

import { formatScheduleTime } from "./scheduleEditor";
import { copy } from "../../../../src/shared/copy";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const WEEKDAY_SHORT = [
  copy.phone.scheduled.sendTime.sun,
  copy.phone.scheduled.sendTime.mon,
  copy.phone.scheduled.sendTime.tue,
  copy.phone.scheduled.sendTime.wed,
  copy.phone.scheduled.sendTime.thu,
  copy.phone.scheduled.sendTime.fri,
  copy.phone.scheduled.sendTime.sat,
];
const MONTH_SHORT = [
  copy.phone.scheduled.sendTime.jan,
  copy.phone.scheduled.sendTime.feb,
  copy.phone.scheduled.sendTime.mar,
  copy.phone.scheduled.sendTime.apr,
  copy.phone.scheduled.sendTime.may,
  copy.phone.scheduled.sendTime.jun,
  copy.phone.scheduled.sendTime.jul,
  copy.phone.scheduled.sendTime.aug,
  copy.phone.scheduled.sendTime.sep,
  copy.phone.scheduled.sendTime.oct,
  copy.phone.scheduled.sendTime.nov,
  copy.phone.scheduled.sendTime.dec,
];

/** A minute-precise instant: a run time carries no seconds. */
function toMinute(at: number): number {
  const date = new Date(at);
  date.setSeconds(0, 0);
  return date.getTime();
}

/** Up to the next five minutes past the hour: "In 1 hour" at 14:22 reads 15:25, not 15:22. */
function upToFiveMinutes(at: number): number {
  const date = new Date(toMinute(at));
  const minutes = date.getMinutes();
  const nextFive = Math.ceil(minutes / 5) * 5;
  if (nextFive !== minutes) date.setMinutes(nextFive);
  return date.getTime();
}

/** The time the picker opens on: the next whole hour at least half an hour away. */
export function defaultSendAt(now: number): number {
  const date = new Date(now);
  date.setMinutes(0, 0, 0);
  date.setHours(date.getHours() + 1);
  if (date.getTime() - now < 30 * MINUTE_MS) date.setHours(date.getHours() + 1);
  return date.getTime();
}

export interface SendTimeChoice {
  label: string;
  at: number;
}

/** The times most runs want, one press each, as the desktop's Once offers them. */
export function quickSendTimes(now: number): SendTimeChoice[] {
  const tomorrowMorning = new Date(now + DAY_MS);
  tomorrowMorning.setHours(9, 0, 0, 0);
  return [
    { label: copy.phone.scheduled.sendTime.in1Hour, at: upToFiveMinutes(now + HOUR_MS) },
    { label: copy.phone.scheduled.sendTime.in3Hours, at: upToFiveMinutes(now + 3 * HOUR_MS) },
    { label: copy.phone.scheduled.sendTime.in5Hours, at: upToFiveMinutes(now + 5 * HOUR_MS) },
    { label: copy.phone.scheduled.sendTime.tomorrow9AM, at: tomorrowMorning.getTime() },
  ];
}

/** Which of the "+" sheet's later times a row is. */
export type LaterTimeId = "half-hour" | "hour" | "evening" | "tomorrow" | "monday";

export interface LaterTime extends SendTimeChoice {
  id: LaterTimeId;
}

/** `now`'s day moved by `days` (calendar days, so a clock change is not an hour off), at `hour`:00. */
function dayAt(now: number, days: number, hour: number): number {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
}

/**
 * The times the "+" sheet's Schedule page offers, one press each, as the
 * desktop's "+" menu offers them (`schedule/sendTime.ts`): in 30 minutes, in an
 * hour, this evening (6 PM, while more than an hour away), tomorrow morning,
 * and Monday morning (left out on a Sunday, when it is tomorrow morning).
 */
export function laterSendTimes(now: number): LaterTime[] {
  const words = copy.phone.scheduled.sendTime;
  const times: LaterTime[] = [
    { id: "half-hour", label: words.in30Minutes, at: upToFiveMinutes(now + 30 * MINUTE_MS) },
    { id: "hour", label: words.in1Hour, at: upToFiveMinutes(now + HOUR_MS) },
  ];
  const evening = dayAt(now, 0, 18);
  if (evening - now > HOUR_MS) times.push({ id: "evening", label: words.thisEvening, at: evening });
  times.push({ id: "tomorrow", label: words.tomorrowMorning, at: dayAt(now, 1, 9) });
  // Days to the next Monday: 1 on a Sunday, 7 on a Monday.
  const toMonday = (8 - new Date(now).getDay()) % 7 || 7;
  if (toMonday > 1) times.push({ id: "monday", label: words.mondayMorning, at: dayAt(now, toMonday, 9) });
  return times;
}

/** When a later time lands, beside its row: "6:00 PM" today, "Thu 9:00 AM" after. */
export function laterTimeHint(at: number, now: number): string {
  const { clock, meridiem } = formatScheduleTime(minutesOfDay(at));
  const time = `${clock} ${meridiem}`;
  return sendDayWords(at, now) === copy.phone.scheduled.sendTime.today ? time : `${WEEKDAY_SHORT[new Date(at).getDay()]} ${time}`;
}

/** `at` moved by whole days, at the same time of day. */
export function withDayOffset(at: number, days: number): number {
  const date = new Date(at);
  date.setDate(date.getDate() + days);
  return toMinute(date.getTime());
}

/** Whether `at` falls on the same calendar day as `now`, or before it: no stepping back past today. */
export function onOrBeforeToday(at: number, now: number): boolean {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return day.getTime() <= today.getTime();
}

/** Minutes past midnight, as the time field holds them. */
export function minutesOfDay(at: number): number {
  const date = new Date(at);
  return date.getHours() * 60 + date.getMinutes();
}

/** `at` moved to another time of day, on the same day. */
export function withMinutesOfDay(at: number, minutes: number): number {
  const date = new Date(at);
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return date.getTime();
}

/** "Today", "Tomorrow", "Wed 14 Oct": the day alone, for the day stepper. */
export function sendDayWords(at: number, now: number): string {
  const date = new Date(at);
  const day = date.toDateString();
  if (day === new Date(now).toDateString()) return copy.phone.scheduled.sendTime.today;
  if (day === new Date(now + DAY_MS).toDateString()) return copy.phone.scheduled.sendTime.tomorrow;
  return `${WEEKDAY_SHORT[date.getDay()]} ${date.getDate()} ${MONTH_SHORT[date.getMonth()]}`;
}

/** "Today 3:00 PM", "Tomorrow 9:00 AM", "Wed 14 Oct, 9:00 AM". */
export function sendTimeWords(at: number, now: number): string {
  const { clock, meridiem } = formatScheduleTime(minutesOfDay(at));
  const day = sendDayWords(at, now);
  return day === copy.phone.scheduled.sendTime.today || day === copy.phone.scheduled.sendTime.tomorrow ? `${day} ${clock} ${meridiem}` : `${day}, ${clock} ${meridiem}`;
}

/** How far off it is, for the readout: "in 2h 13m"; null once it has passed. */
export function sendTimeFromNow(at: number, now: number): string | null {
  if (at <= now) return null;
  const ms = at - now;
  if (ms < MINUTE_MS) return copy.phone.scheduled.sendTime.inUnderAMinute;
  const minutes = Math.floor(ms / MINUTE_MS);
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
  if (hours > 0) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  return `in ${mins}m`;
}

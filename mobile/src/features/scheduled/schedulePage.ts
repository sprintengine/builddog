// The "+" sheet's Schedule page, as the desktop's "+" menu has it
// (`agentComposer/schedule/ScheduleMenu.tsx`): the quick times, one press each,
// then Custom…, which opens the schedule's own sheet, and Don't schedule while
// one is set. Pure, so the regression suite reads the rows the sheet draws.
//
// The page sets when; it does not send. In a chat the time becomes the tag
// beside the "+" and the send schedules; in New the launch becomes a scheduled
// agent on that time. The desktop's page also lists the repeats used last; those
// are kept in the desktop window's own storage and never cross the wire, so the
// phone has none to offer, and a repeat is set through Custom….

import { laterSendTimes, laterTimeHint, type LaterTimeId } from "./sendTime";
import { copy } from "../../../../src/shared/copy";

/** What a screen hands the "+" sheet for its Schedule page. */
export interface PhoneScheduleMenu {
  /** `message`: the next message into a chat. `chat`: New, started later as a scheduled agent. */
  target: "message" | "chat";
  /** The one time in force, whose row is checked; null for a repeat, or nothing scheduled. */
  currentAt: number | null;
  /** Whether anything is scheduled. */
  on: boolean;
  /** A quick time was picked. */
  onPick: (at: number) => void;
  /** Stop scheduling; absent where it cannot stop. */
  onClear?: () => void;
}

export type SchedulePageRow =
  | { kind: "later"; id: LaterTimeId; label: string; hint: string; at: number; selected: boolean }
  | { kind: "custom"; label: string }
  | { kind: "clear"; label: string };

export function schedulePageTitle(target: PhoneScheduleMenu["target"]): string {
  const words = copy.phone.scheduled.schedulePage;
  return target === "message" ? words.sendThisMessageLater : words.startThisChatLater;
}

/** The page's rows, top to bottom, against the clock they are drawn at. */
export function schedulePageRows(model: Pick<PhoneScheduleMenu, "currentAt" | "on" | "onClear">, now: number): SchedulePageRow[] {
  const words = copy.phone.scheduled.schedulePage;
  const rows: SchedulePageRow[] = laterSendTimes(now).map((choice) => ({
    kind: "later",
    id: choice.id,
    label: choice.label,
    hint: laterTimeHint(choice.at, now),
    at: choice.at,
    selected: model.currentAt === choice.at,
  }));
  rows.push({ kind: "custom", label: words.custom });
  if (model.on && model.onClear) rows.push({ kind: "clear", label: words.dontSchedule });
  return rows;
}

/**
 * Where a quick time lands when it is pressed: the clock is read again then,
 * so a page left open does not schedule the time it was drawn for, which may
 * have passed. `drawn` stands in for a row the clock no longer offers.
 */
export function laterTimeAtPress(id: LaterTimeId, drawn: number, now: number): number {
  return laterSendTimes(now).find((choice) => choice.id === id)?.at ?? drawn;
}

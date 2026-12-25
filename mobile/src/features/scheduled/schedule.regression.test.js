/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

// New chat's schedule is the desktop's picker. Its cron reader is the
// desktop's own file, imported, and its tab model is the desktop's, mirrored;
// these tests hold the mirror to its source and the ported pieces to what the
// desktop's say.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const repoRoot = path.resolve(__dirname, "../../../..");
const { cronFromEditorState, editorStateFromCron, switchTab } = require(
  path.join(buildRoot, "src/features/scheduled/scheduleEditor.js"),
);
const { DEFAULT_SCHEDULE_CRON, nextFreeTime, readPickedSchedule, readSchedule, typedTime } = require(
  path.join(buildRoot, "src/features/scheduled/schedulePick.js"),
);
const {
  defaultSendAt,
  onOrBeforeToday,
  quickSendTimes,
  sendDayWords,
  sendTimeFromNow,
  sendTimeWords,
  withDayOffset,
} = require(path.join(buildRoot, "src/features/scheduled/sendTime.js"));

const read = (relative) => fs.readFileSync(path.join(repoRoot, relative), "utf8");

test("the picker's tab model is the desktop's, but for where it finds the cron reader and the catalogue", () => {
  const desktop = read("src/renderer/src/components/workspace/agentComposer/schedule/scheduleEditor.ts");
  const phone = read("mobile/src/features/scheduled/scheduleEditor.ts");
  assert.equal(
    phone,
    desktop
      .replace("'../../../../../../shared/cron'", "'../../../../src/shared/cron'")
      .replace("'../../../../../../shared/copy'", "'../../../../src/shared/copy'"),
  );
});

test("the tabs write the everyday repeats, and read them back", () => {
  const weekdays = editorStateFromCron(DEFAULT_SCHEDULE_CRON);
  assert.equal(weekdays.tab, "weekly");
  assert.deepEqual(weekdays.weekdays, [1, 2, 3, 4, 5]);
  assert.equal(cronFromEditorState({ ...weekdays, times: [9 * 60, 13 * 60 + 30] }), "0 9 * * 1,2,3,4,5; 30 13 * * 1,2,3,4,5");
  assert.equal(cronFromEditorState(switchTab(weekdays, "daily")), "0 9 * * *");
  assert.equal(switchTab(weekdays, "cron").cronText, "0 9 * * 1,2,3,4,5");
  assert.equal(nextFreeTime([9 * 60]), 10 * 60);
  assert.equal(nextFreeTime([23 * 60, 0]), 60);
});

test("a time is read at each key, so closing the sheet mid-typing keeps it", () => {
  const from = 21 * 60;
  assert.equal(typedTime("3", from), 15 * 60, "a bare hour keeps the field's PM");
  assert.equal(typedTime("3am", from), 3 * 60);
  assert.equal(typedTime("10:", from), from, "half a time is no time yet");
  assert.equal(typedTime("10:30", from), 22 * 60 + 30);
  assert.equal(typedTime("", from), from);
});

test("a schedule reads as words and its next runs, or says what is wrong", () => {
  const now = new Date(2026, 9, 30, 10, 0).getTime();
  const daily = readSchedule("0 9 * * *", "UTC", now);
  assert.equal(daily.ok, true);
  assert.equal(daily.next.length, 3);
  const bad = readSchedule("0 25 * * *", "UTC", now);
  assert.equal(bad.ok, false);
  assert.equal(bad.field, "hour");
  const later = new Date(2026, 9, 30, 15, 0).getTime();
  assert.deepEqual(readPickedSchedule({ cron: DEFAULT_SCHEDULE_CRON, once: later }, "UTC", now), {
    ok: true,
    words: "Once, Today 3:00 PM",
    next: ["Today 3:00 PM"],
  });
  assert.equal(readPickedSchedule({ cron: DEFAULT_SCHEDULE_CRON, once: now - 1 }, "UTC", now).ok, false);
});

test("Once opens on the desktop's default and offers its quick times", () => {
  const now = new Date(2026, 9, 30, 10, 47).getTime();
  assert.equal(defaultSendAt(now), new Date(2026, 9, 30, 12, 0).getTime(), "the next whole hour at least half an hour off");
  assert.equal(defaultSendAt(new Date(2026, 9, 30, 10, 10).getTime()), new Date(2026, 9, 30, 11, 0).getTime());
  assert.deepEqual(
    quickSendTimes(now).map((choice) => choice.label),
    ["In 1 hour", "In 3 hours", "In 5 hours", "Tomorrow 9 AM"],
  );
  assert.equal(quickSendTimes(now)[0].at, new Date(2026, 9, 30, 11, 50).getTime());
  assert.equal(quickSendTimes(now)[3].at, new Date(2026, 9, 31, 9, 0).getTime());
});

test("the day steps, never back past today, and is said as the desktop says it", () => {
  const now = new Date(2026, 9, 30, 10, 0).getTime();
  const noon = new Date(2026, 9, 30, 12, 0).getTime();
  assert.equal(onOrBeforeToday(noon, now), true);
  const tomorrow = withDayOffset(noon, 1);
  assert.equal(onOrBeforeToday(tomorrow, now), false);
  assert.equal(sendDayWords(tomorrow, now), "Tomorrow");
  assert.equal(sendTimeWords(noon, now), "Today 12:00 PM");
  assert.equal(sendTimeWords(withDayOffset(noon, 3), now), "Mon 2 Nov, 12:00 PM");
  assert.equal(sendTimeFromNow(noon, now), "in 2h");
  assert.equal(sendTimeFromNow(now - 1, now), null);
});

test("a scheduled message's row says when it goes, as the desktop's does", () => {
  const { scheduledMessageStatus } = require(path.join(buildRoot, "src/features/scheduled/scheduledMessages.js"));
  const now = new Date(2026, 9, 30, 10, 0).getTime();
  const at = new Date(2026, 9, 30, 15, 0).getTime();
  assert.equal(scheduledMessageStatus({ sendAt: at }, now), "Sends Today 3:00 PM");
  assert.equal(scheduledMessageStatus({ sendAt: at, sending: true }, now), "Sending…");
  assert.equal(scheduledMessageStatus({ sendAt: at, waitingSince: now }, now), "Sends when this turn ends");
  assert.equal(scheduledMessageStatus({ sendAt: at, failure: "The chat is archived." }, now), "Couldn't send: the chat is archived.");
  assert.equal(scheduledMessageStatus({ sendAt: at, failure: " " }, now), "Couldn't send: the chat didn’t accept it.");
});

test("the + sheet's Schedule page offers the desktop menu's quick times, then Custom…", () => {
  const { laterSendTimes, laterTimeHint } = require(path.join(buildRoot, "src/features/scheduled/sendTime.js"));
  const { schedulePageRows, schedulePageTitle } = require(path.join(buildRoot, "src/features/scheduled/schedulePage.js"));
  // Friday 30 October 2026, 10:47.
  const now = new Date(2026, 9, 30, 10, 47).getTime();
  assert.deepEqual(
    laterSendTimes(now).map((choice) => [choice.label, choice.at]),
    [
      ["In 30 minutes", new Date(2026, 9, 30, 11, 20).getTime()],
      ["In 1 hour", new Date(2026, 9, 30, 11, 50).getTime()],
      ["This evening", new Date(2026, 9, 30, 18, 0).getTime()],
      ["Tomorrow morning", new Date(2026, 9, 31, 9, 0).getTime()],
      ["Monday morning", new Date(2026, 10, 2, 9, 0).getTime()],
    ],
  );
  assert.equal(laterTimeHint(new Date(2026, 9, 30, 18, 0).getTime(), now), "6:00 PM");
  assert.equal(laterTimeHint(new Date(2026, 9, 31, 9, 0).getTime(), now), "Sat 9:00 AM");
  // This evening goes once it is less than an hour off; Monday morning on a Sunday.
  assert.ok(!laterSendTimes(new Date(2026, 9, 30, 17, 30).getTime()).some((choice) => choice.id === "evening"));
  assert.ok(!laterSendTimes(new Date(2026, 10, 1, 10, 0).getTime()).some((choice) => choice.id === "monday"));

  assert.equal(schedulePageTitle("message"), "Send this message later");
  assert.equal(schedulePageTitle("chat"), "Start this chat later");
  const off = schedulePageRows({ currentAt: null, on: false, onClear: () => {} }, now);
  assert.deepEqual(
    off.map((row) => row.label),
    ["In 30 minutes", "In 1 hour", "This evening", "Tomorrow morning", "Monday morning", "Custom…"],
  );
  const evening = new Date(2026, 9, 30, 18, 0).getTime();
  const on = schedulePageRows({ currentAt: evening, on: true, onClear: () => {} }, now);
  assert.equal(on.find((row) => row.kind === "later" && row.selected)?.label, "This evening");
  assert.equal(on.at(-1).label, "Don't schedule");
  // A press reads the clock again: a page left open 40 minutes still lands ahead.
  const { laterTimeAtPress } = require(path.join(buildRoot, "src/features/scheduled/schedulePage.js"));
  const drawn = off[0].at;
  const pressed = laterTimeAtPress("half-hour", drawn, now + 40 * 60 * 1000);
  assert.ok(pressed > now + 40 * 60 * 1000);
  assert.equal(laterTimeAtPress("evening", evening, new Date(2026, 9, 30, 17, 30).getTime()), evening, "a row the clock no longer offers keeps its time");
  // A schedule being edited stays one: no way out from the page.
  assert.equal(schedulePageRows({ currentAt: evening, on: true }, now).at(-1).label, "Custom…");
});

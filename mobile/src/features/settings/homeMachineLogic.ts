import type { HomeMachineState, HomeMachineWaiting } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// What a paired desktop's page says of the home machine: which one it is, and
// what waits on that desktop, why, and what the person can do about it.

const words = copy.phone.settings.desktopHomeMachine;

export type HomeMachineLine = { title: string; detail?: string };

/** The home machine by the name it has now, which can differ from the one it had when it was chosen. */
export function homeMachineName(state: HomeMachineState, desktopName: string): string {
  if (!state.home) return "";
  if (state.home.here) return desktopName;
  const { environmentId, name } = state.home;
  return state.candidates.find((each) => each.environmentId === environmentId)?.name ?? name;
}

/** Whether there is a machine to choose that is not the home machine already. */
export function hasAnotherHomeMachine(state: HomeMachineState): boolean {
  return state.candidates.some((each) => each.environmentId !== state.home?.environmentId);
}

/** The first row: which machine is home, and whether this desktop is up to date with it, or may not be. */
export function homeMachineLine(state: HomeMachineState, desktopName: string, canChoose: boolean): HomeMachineLine {
  if (state.notAllowed)
    return { title: state.home ? words.isHome(homeMachineName(state, desktopName)) : words.noneYet, detail: state.notAllowed };
  if (!state.home) return { title: canChoose ? words.choose : words.noneYet, detail: words.whatChoosingDoes };
  const title = words.isHome(homeMachineName(state, desktopName));
  // The home machine has nothing to be up to date with, and a desktop that
  // keeps its own settings is not behind. What waits has rows of its own.
  if (state.home.here || !state.takesPart || state.waiting.length > 0) return { title };
  return { title, detail: state.upToDate ? words.upToDate(desktopName) : words.notYet(desktopName) };
}

/** One row for each reason that something waits. */
export function homeMachineWaitingLine(
  waiting: HomeMachineWaiting,
  state: HomeMachineState,
  desktopName: string,
): HomeMachineLine {
  const home = homeMachineName(state, desktopName);
  const place = waiting.onHome ? home : desktopName;
  const names = waiting.items.map((item) => item.name);
  const line = (title: string, ...sentences: (string | null | undefined)[]): HomeMachineLine => ({
    title,
    detail: sentences.filter(Boolean).join(" "),
  });
  const held = waiting.count > 0 ? words.waiting(names, waiting.count) : null;
  const which = waiting.count > 0 ? words.named(names, waiting.count) : null;
  switch (waiting.reason) {
    case "away":
      if (waiting.message) return line(waiting.message, held);
      return line(words.away(desktopName, home), held, words.awayNext(home));
    case "needs_update":
      return line(words.homeTooOld(home), words.homeTooOldNext);
    case "not_paired":
      return line(words.notPaired(desktopName, home), held, waiting.message, words.notPairedNext(desktopName, home));
    case "too_large":
      return line(words.tooLarge(place), which, waiting.message, words.tooLargeNext(place));
    case "cannot_write":
      return line(words.cannotWrite(place), which, waiting.message, words.cannotWriteNext(place));
  }
}

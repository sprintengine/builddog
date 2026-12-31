import type { ComputerView, Resident, ResidentComputer } from "../../../../packages/studio-protocol/src/public";
import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";
import type { DesktopAgents } from "../../api/residents";
import { chatListUpdateLine, type ChatListStale } from "../conversations/conversationListLogic";
import { copy } from "../../../../src/shared/copy";

// What the Dog bots screens say, and which of the dog's moves a face makes for each
// state. Pure, with no React Native, so the regression suite reads the same
// rules.

const words = copy.phone.residents;

export type ResidentClip = "working" | "waiting-for-input" | "sleep";

/** The move that a state wears (docs/design/long-lived-agents.md). */
export function residentClip(state: Resident["state"]): ResidentClip {
  if (state === "working") return "working";
  return state === "asleep" ? "sleep" : "waiting-for-input";
}

/**
 * The one line under a name in the list: what it needs of the person first,
 * then what it is doing, and otherwise the start of its last message.
 */
export function residentLine(resident: Pick<Resident, "state" | "needs" | "lastLine">): string {
  const last = resident.lastLine?.trim() || null;
  switch (resident.state) {
    case "needs-you":
      return resident.needs?.trim() ? words.list.needsYouTo(resident.needs.trim()) : words.list.needsYou;
    case "failed":
      return words.list.stopped;
    case "working":
      return last ? words.list.workingAfter(last) : words.list.working;
    default:
      return last ?? words.list.ready;
  }
}

/** What a screen reader says for a row, where the face says the state to the eye. */
export function residentSpoken(
  resident: Pick<Resident, "name" | "state" | "needs" | "lastLine" | "unread">,
  computer: string | null = null,
): string {
  const parts = [resident.name, ...(computer ? [computer] : []), residentLine(resident)];
  if (resident.state === "asleep") parts.push(words.list.asleep);
  if (resident.unread) parts.push(words.list.unread);
  return parts.join(", ");
}

/** What tells one paired desktop from another here. */
type Desktop = { deviceId: string; desktopName: string; environmentId?: string };
type WithAgents<S> = { session: S; agents: DesktopAgents };

/**
 * The desktop where a new one is made, and whether one can be made there now.
 * `refused` is a desktop whose BuildDog is from before them, or that does not
 * let this phone use them.
 */
export type NewResidentPlace<S> = {
  state: "ready" | "off" | "policy" | "away" | "refused";
  /** What the person calls it. */
  name: string;
  /** Null for a home machine that this phone is not paired with. */
  session: S | null;
};

/**
 * Where a new one is made: on the home machine, or, while the person has not
 * chosen one, on the desktop that the phone is looking at. Every desktop knows
 * the choice and the later one wins, so it is known while any of them answers.
 * Null while nothing is known yet.
 */
export function newResidentPlace<S extends Desktop>(
  desktops: readonly WithAgents<S>[],
  lookingAt: string | null,
): NewResidentPlace<S> | null {
  const said = desktops.filter(({ agents }) => agents.home !== undefined);
  if (said.length === 0) return null;
  const choices = said.flatMap(({ session, agents }) => (agents.home ? [{ session, home: agents.home }] : []));
  const latest = choices.sort((a, b) => b.home.chosenAt - a.home.chosenAt)[0];
  if (!latest) {
    const here = desktops.find(({ session }) => session.deviceId === lookingAt);
    return here ? placeAt(here) : null;
  }
  const { home } = latest;
  const there = desktops.find(({ session, agents }) =>
    home.here
      ? session === latest.session
      : session.environmentId === home.environmentId ||
        (agents.home?.here && agents.home.environmentId === home.environmentId),
  );
  return there ? placeAt(there) : { state: "away", name: home.name, session: null };
}

function placeAt<S extends Desktop>({ session, agents }: WithAgents<S>): NewResidentPlace<S> | null {
  const at = (state: NewResidentPlace<S>["state"]) => ({ state, name: session.desktopName, session });
  if (agents.reach === "away") return at("away");
  if (agents.reach === "asking") return null;
  if (agents.residents) return at(agents.residents.availability === "on" ? "ready" : agents.residents.availability);
  return agents.home === undefined ? null : at("refused");
}

/**
 * The desktop that an open maker makes a new one on. It stays the one that the
 * maker opened for while that is still the place, so that a connection that
 * drops loses nothing that was typed, and another place that is ready takes
 * over. Null where the place moved to one that can't take a new one now.
 */
export function makerDesktop<S extends Desktop>(
  place: NewResidentPlace<S> | null,
  opened: S | undefined,
): S | null | undefined {
  if (!place || place.state === "ready") return place?.session ?? opened;
  return place.session && place.session.deviceId === opened?.deviceId ? place.session : null;
}

/** Why a new one can't be made, or null where one can. */
export function noNewResidentLine(
  { state, name, session }: Pick<NewResidentPlace<{ deviceId: string }>, "state" | "name" | "session">,
  stale: readonly ChatListStale[],
): string | null {
  switch (state) {
    case "ready":
      return null;
    case "off":
      return words.list.turnedOff(name);
    case "policy":
      return words.list.notAllowed(name);
    case "away":
      return (session && chatListUpdateLine(stale, session.deviceId)) ?? words.list.homeAway(name);
    case "refused":
      return words.list.refused(name);
  }
}

export type ListedResident<S> = {
  session: S;
  resident: Resident;
  /** The computer that it lives on, where that is not the one that new ones are made on. */
  computer: string | null;
};

/** Every desktop's agents as one list, the ones where new ones are made first. */
export function listedResidents<S extends Desktop>(
  desktops: readonly WithAgents<S>[],
  place: NewResidentPlace<S> | null,
): ListedResident<S>[] {
  const isHome = ({ session }: WithAgents<S>) => session === place?.session;
  return [...desktops.filter(isHome), ...desktops.filter((desktop) => !isHome(desktop))].flatMap((desktop) => {
    const { session, agents } = desktop;
    if (agents.residents?.availability !== "on") return [];
    const computer = isHome(desktop) || desktops.length === 1 ? null : session.desktopName;
    return agents.residents.residents.map((resident) => ({ session, resident, computer }));
  });
}

/** Whether agents are on at any paired desktop, which is what the way to them is shown for. */
export function agentsAreOn(desktops: readonly { agents: DesktopAgents }[]): boolean {
  return desktops.some(({ agents }) => agents.residents?.availability === "on");
}

/** What to say while the computer is made or started: the step that it is on, or null once it runs. */
export function computerStep(computer: ResidentComputer | null | undefined): string | null {
  if (!computer || computer.state === "running" || computer.state === "failed") return null;
  const step = computer.steps[computer.steps.length - 1];
  if (step) return step;
  return computer.state === "making" || computer.state === "none" ? words.chat.makingComputer : words.chat.wakingComputer;
}

/** What the foot of the browser says about who has the page. */
export function browserLine(name: string, view: ComputerView): string {
  if (view.control === "you") return words.browser.youHaveControl;
  if (view.control === "someone-else") return words.browser.controlElsewhere;
  if (view.help) return view.help.reason;
  return words.browser.watching(name);
}

/** The site of the open page, which is what tells a person where they are about to type. */
export function siteOf(url: string | null): string | null {
  const host = /^https?:\/\/([^/?#]+)/iu.exec(url ?? "")?.[1];
  // What stands before an "@" is not the site, however much it looks like one.
  return host ? host.slice(host.lastIndexOf("@") + 1).toLowerCase() : null;
}

/**
 * Whether a row of an agent's chat is put on a bubble, since the chat stands
 * on a painting. The person's words, a failed turn and the cards bring a
 * ground of their own, and a turn whose changes have nothing to say draws nothing.
 */
export function onBubble(
  row: Pick<ConversationRow, "kind"> & { role?: string; failure?: unknown; note?: boolean; changes?: unknown },
): boolean {
  switch (row.kind) {
    case "message":
      return row.role !== "user" && !row.failure;
    case "command":
      return row.note === true;
    case "diff":
      return row.changes !== undefined;
    case "agent":
    case "plan":
      return false;
    default:
      return true;
  }
}

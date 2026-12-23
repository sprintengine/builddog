import type { ComputerView, Resident, ResidentComputer } from "../../../../packages/studio-protocol/src/public";
import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";
import type { DesktopAgents } from "../../api/residents";
import { copy } from "../../../../src/shared/copy";

// What the Agents screens say, and which of Dog's moves a face makes for each
// state. Pure, with no React Native, so the regression suite reads the same
// rules.

const words = copy.phone.residents;

export type ResidentClip = "working" | "waiting-for-input" | "sleep";

/** The move of Dog's that a state wears (docs/design/long-lived-agents.md). */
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
export function residentSpoken(resident: Pick<Resident, "name" | "state" | "needs" | "lastLine" | "unread">): string {
  const parts = [resident.name, residentLine(resident)];
  if (resident.state === "asleep") parts.push(words.list.asleep);
  if (resident.unread) parts.push(words.list.unread);
  return parts.join(", ");
}

export type AgentsGroup<S> = {
  session: S;
  /** Whether Dog is first in it. */
  dog: boolean;
  /** Whether the desktop's agents are on, so that one can be made there. */
  on: boolean;
  residents: Resident[];
};

/** The desktops with something to list, each with Dog first while he is on. */
export function agentsGroups<S>(desktops: readonly { session: S; agents: DesktopAgents }[]): AgentsGroup<S>[] {
  return desktops.flatMap(({ session, agents }) => {
    const on = agents.residents?.availability === "on";
    if (!on && !agents.dog) return [];
    return [{ session, dog: agents.dog, on, residents: on ? agents.residents!.residents : [] }];
  });
}

/** Whether the Agents button takes the place of Dog's: once agents are on, on any paired desktop. */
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

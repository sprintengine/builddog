// The Skills sheet's rules on the phone: what the desktop's Skills card lists
// (`agentChat/chatSkills.tsx`), read through the shared rules in the timeline
// package. Pure, so the regression suite reads what the sheet draws.

import { insertChatSkill, type ChatCommand, type ChatSkillInsert } from "../../../../packages/conversation-timeline/src/public";
import type { ConversationSkillArtwork } from "../../../../packages/conversation-protocol/src/skillArtwork";
import { splitQuoteDraft } from "./quoteLogic";

/**
 * The draft with a picked skill in it, as the desktop's card puts one in. The
 * phone's box does not say where its caret is, so a skill goes at the start of
 * the message as `/name `, where the CLI runs it with what was typed after it.
 * A draft that opens with quoted passages, or with a skill already, keeps
 * them first: the skill then goes in at the end as words the agent follows.
 */
export function skillIntoDraft(text: string, skill: ChatSkillInsert): string {
  const quoted = splitQuoteDraft(text).quotes.length > 0;
  // A message that already opens with a skill keeps it there: the CLI runs
  // only the first, so another one goes after it as words.
  const opensWithSkill = /^\s*[/$]\S/u.test(text);
  return insertChatSkill(text, quoted || opensWithSkill ? text.length : 0, skill).draft;
}

/** What the Skills sheet shows while it reads, once it has, or when it could not. */
export type SkillsRead =
  | { state: "idle" }
  | { state: "loading" }
  | {
      state: "ready";
      skills: readonly { name: string; description?: string; insertText?: string; pluginArtwork?: ConversationSkillArtwork }[];
      /** The rows of the same `/` list that are the agent's own commands, for the Actions page. */
      commands: readonly ChatCommand[];
    }
  | { state: "failed"; message: string };

/** The count the Skills pill shows: none until the sheet has read the list once. */
export function skillsPillCount(read: SkillsRead): number | null {
  return read.state === "ready" ? read.skills.length : null;
}

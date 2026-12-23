import { copy } from "../../../../src/shared/copy";

/**
 * What a message that opens with `/btw` becomes. The agent's CLI answers
 * `/btw` only in a terminal, and sent as a message it costs a turn that says
 * so, so it is never sent as one: it is asked beside the chat where the chat's
 * agent answers side questions, and refused in words elsewhere. Null for any
 * other message.
 */
export function sideQuestionOf(
  text: string,
  chat: { answers: boolean | undefined; uploads: number },
): { question: string } | { refusal: string } | null {
  const match = /^\/btw(?:\s+([\s\S]*))?$/iu.exec(text.trim());
  if (!match) return null;
  if (!chat.answers) return { refusal: copy.phone.conversations.sideQuestion.thisAgentTakesNone };
  if (chat.uploads > 0) return { refusal: copy.panels.agentChat.composerAppCommands.aSideQuestionTakesWords };
  const question = match[1]?.trim();
  return question ? { question } : { refusal: copy.phone.conversations.sideQuestion.typeTheQuestion };
}

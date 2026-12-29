// How a message that another agent sends into a chat opens
// (main/automation/conversation-chat-tools.ts). The chat it reaches may hold it
// until its turn ends, and it is then recorded as any message is, with nothing
// that says who wrote it: these words are all that tells it from the person's own.

export function agentMessageHeading(from: string): string {
  // not-copy: this heads the message that the receiving agent takes as its input, so it is part of a prompt.
  return `[Sent by the agent in ${from.replace(/\s+/gu, ' ')} through BuildDog, not by the person.]`
}

/** What marks a message or a first prompt as one of the person's dog bots' own. */
export function dogBotMark(name: string): string {
  // not-copy: this marks the message that the receiving agent takes as its input, so it is part of a prompt.
  return `[Sent by the person's dog bot "${name.replace(/\s+/gu, ' ')}" through BuildDog, not by the person.]`
}

const HEADING = /^\[Sent by the (?:agent in|person's dog bot) [^\n]* through BuildDog, not by the person\.\]/u

/** Whether another agent wrote a message, though nothing on its record says so. */
export const isAgentsMessage = (text: string): boolean => HEADING.test(text.trimStart())

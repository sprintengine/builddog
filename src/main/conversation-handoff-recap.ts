import type { ConversationMessage } from './providers/conversation-provider-adapter'

// What a new agent is told of a chat that moved to it
// (ConversationRuntime.switchAgent): the latest messages whole, the ones
// before them shortened, and the oldest left to the file that holds them all.

/** How many characters of the newest messages are carried whole. */
const WHOLE_CHARS = 32_000
/** How many characters the recap holds in all. */
const TOTAL_CHARS = 48_000
/** How much of an older message is kept. */
const OLDER_CHARS = 500

function shortened(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit).trimEnd()} […]`
}

/** The end of a conversation, held to a budget, oldest first. */
export function recapMessages(history: readonly ConversationMessage[]): ConversationMessage[] {
  const recap: ConversationMessage[] = []
  let held = 0
  let whole = true
  for (const message of [...history].reverse()) {
    // Once one no longer fits whole, every message before it is an older one.
    whole &&= held + message.content.length <= WHOLE_CHARS
    // The newest message of all is cut to what is left whole, not to an older one's line.
    const content = whole ? message.content : shortened(message.content, recap.length ? OLDER_CHARS : WHOLE_CHARS)
    if (held + content.length > TOTAL_CHARS) break
    held += content.length
    recap.unshift({ role: message.role, content })
  }
  return recap
}

/** The line that opens a recap: what it is, and where the whole conversation can be read. */
export function recapIntro(path: string): string {
  // not-copy: this opens the first message that the new agent receives as its input, and no person reads it.
  return `Another agent had this conversation until now, and you are carrying it on. Its most recent messages follow, with older ones shortened or left out. The whole text (messages only, no tool calls) is at \`${path}\`, if you need more of it and can read that file.`
}

/** The recap as text, for an agent that is not handed the messages themselves. */
export function recapText(path: string, history: readonly ConversationMessage[]): string {
  return [
    recapIntro(path),
    ...history.map((message) => `${message.role}: ${message.content}`),
    // not-copy: this ends what the agent is told ahead of the person's message, and no person reads it.
    'That is the conversation so far. The new message follows.',
  ].join('\n\n')
}

import { STUDIO_PRODUCT_NAME } from './product-identity'

// How a message Studio sends an agent itself opens: a launched agent's news
// (main/agent-launch-notices.ts), a resume after a usage limit
// (main/usage-limits/resume.ts).
//
// The agent receives the message as a plain user turn: neither a CLI's prompt
// nor its SDK has a field for who is speaking, and a terminal agent reads
// whatever is typed at its prompt. Without a name in the words it would take
// Studio's notice for the person's instruction, so the text keeps a short one.
// Who reads the chat does not need it: the chat's own record marks the
// message (`origin` on its `user_message`), and the chat view draws it as
// Studio's row under Studio's name, so the row leaves the prefix out.
export const STUDIO_NOTICE_PREFIX = `[${STUDIO_PRODUCT_NAME}]`

// The prefix notices carried under the product's earlier names. A chat's record
// keeps the words it was sent, so a notice from then still opens with it.
// not-copy: these are the product's earlier names, matched against the start of a stored notice
const LEGACY_STUDIO_NOTICE_PREFIXES = ['[Build Dog]', '[Code Dog]', '[SprintEngine Studio]']

/** The notice's words without the name it opens with, for a row that already says it is Studio's. */
export function withoutStudioNoticePrefix(text: string): string {
  const trimmed = text.trimStart()
  const prefix = [STUDIO_NOTICE_PREFIX, ...LEGACY_STUDIO_NOTICE_PREFIXES].find((each) => trimmed.startsWith(each))
  return prefix ? trimmed.slice(prefix.length).trimStart() : text
}

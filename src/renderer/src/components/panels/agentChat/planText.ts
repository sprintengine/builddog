// A plan's words, read without drawing it. The window loads this file when it
// starts (the chat's find reads plans), and planCard.tsx only with a chat.

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/u

/** The plan's own name: its first heading, when it has one. */
export function planTitle(plan: string): string | null {
  for (const line of plan.split(/\r?\n/u)) {
    const match = HEADING.exec(line)
    if (match?.[1]) return match[1]
  }
  return null
}

/** The plan as the card shows it: a leading heading is already the card's title. */
export function planBody(plan: string): string {
  const lines = plan.trim().split(/\r?\n/u)
  if (lines[0] && HEADING.test(lines[0])) lines.shift()
  return lines.join('\n').trim()
}

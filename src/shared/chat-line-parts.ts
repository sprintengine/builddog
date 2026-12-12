// What a one-line chat row shows before its title: the project's icon, the
// project's name and the connection, each on or off by itself (owner request
// 2026-12-12). The desktop's sidebar and the phone's Home each keep their own
// choice, and both read it here, so the parts mean the same in both.
//
// Until then it was one choice of four, `title`, `project`, `connection` or
// `both`, where the project was always its icon and its name together. A
// stored one of those reads as the parts that it showed.

export type ChatLinePart = 'icon' | 'name' | 'connection'
export type ChatLineParts = Record<ChatLinePart, boolean>

/** The parts in the order that the choices list them. */
export const CHAT_LINE_PARTS: readonly ChatLinePart[] = ['icon', 'name', 'connection']

export const DEFAULT_CHAT_LINE_PARTS: ChatLineParts = { icon: true, name: true, connection: false }

const OLDER_CHOICES: Record<string, ChatLineParts> = {
  title: { icon: false, name: false, connection: false },
  project: { icon: true, name: true, connection: false },
  connection: { icon: false, name: false, connection: true },
  both: { icon: true, name: true, connection: true },
}

/** The stored parts, else what the older stored choice showed, else the default. */
export function readChatLineParts(stored: unknown, olderChoice?: unknown): ChatLineParts {
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const parts = stored as Record<string, unknown>
    const read = (part: ChatLinePart): boolean =>
      typeof parts[part] === 'boolean' ? (parts[part] as boolean) : DEFAULT_CHAT_LINE_PARTS[part]
    return { icon: read('icon'), name: read('name'), connection: read('connection') }
  }
  return typeof olderChoice === 'string' && Object.hasOwn(OLDER_CHOICES, olderChoice)
    ? OLDER_CHOICES[olderChoice]
    : DEFAULT_CHAT_LINE_PARTS
}

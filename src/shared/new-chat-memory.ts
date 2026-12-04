import { normalizeProjectRootKey } from './knowledge-base'

// What a project's New chat remembers between chats (owner ruling 2026-12-03):
// where its Worktree switch was last left. Some projects are worked on in
// worktrees and some never are, so each project keeps its own position. It is
// kept in the launch settings of the machine that runs the chats
// (`projectNewChatWorktree`), so the desktop, a paired desktop and the phone
// all open a new chat there with the switch in the same place. A project with
// no entry opens with it on, as every new chat did before.
//
// The knowledge base a new chat picks is the project's own setting already
// (`projectKnowledgeRoots`), so it needs nothing here.

/** The key a project's position is kept under: its root as written, with forward slashes and no trailing one. */
export function newChatMemoryKey(projectRoot: string | null | undefined): string | null {
  return normalizeProjectRootKey(projectRoot)
}

/** The same key but for case, as a path on a machine that ignores case is compared. */
export function sameNewChatMemoryKey(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase()
}

/**
 * Whether a new chat in the project at `projectRoot` opens in a worktree of
 * its own: what the switch was last left at there, else on.
 */
export function newChatWorktreeFor(
  remembered: Record<string, boolean> | null | undefined,
  projectRoot: string | null | undefined,
): boolean {
  const key = newChatMemoryKey(projectRoot)
  if (!key || !remembered) return true
  if (Object.hasOwn(remembered, key)) return remembered[key] !== false
  for (const [entry, on] of Object.entries(remembered)) {
    const entryKey = newChatMemoryKey(entry)
    if (entryKey && sameNewChatMemoryKey(entryKey, key)) return on !== false
  }
  return true
}

/** The switch's starting value as New chat's composer holds it: '' is on with a name made up at start, null is off. */
export function newChatWorktreeName(on: boolean): '' | null {
  return on ? '' : null
}

/** The positions from a stored record, read fail-soft: an entry that is not true or false is dropped. */
export function normalizeProjectNewChatWorktree(value: unknown): Record<string, boolean> {
  const remembered: Record<string, boolean> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return remembered
  for (const [rawKey, on] of Object.entries(value)) {
    const key = newChatMemoryKey(rawKey)
    if (key && typeof on === 'boolean') remembered[key] = on
  }
  return remembered
}

/** A patch's positions, read fail-soft: true or false sets one, null removes it, anything else is dropped. */
export function normalizeProjectNewChatWorktreePatch(value: unknown): Record<string, boolean | null> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const patch: Record<string, boolean | null> = {}
  for (const [rawKey, on] of Object.entries(value)) {
    const key = newChatMemoryKey(rawKey)
    if (key && (typeof on === 'boolean' || on === null)) patch[key] = on
  }
  return patch
}

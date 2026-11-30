/**
 * Whether a listed worktree is locked against the person: locked, and not by
 * the in-use mark the agent of the BuildDog that listed it placed. That mark
 * is how a chat holds its own worktree (a pool slot, one New chat cut), so
 * its checkout is not locked to it. The listing is answered by the machine the
 * worktree is on (an SSH machine's for its chats), which judges whose mark it
 * is. Another profile's mark, or a lock placed by hand, is a lock.
 */
export function lockedAgainstPerson(worktree: Pick<GitWorktreeEntry, 'locked' | 'agentLock'>): boolean {
  return worktree.locked && worktree.agentLock !== 'this-profile'
}

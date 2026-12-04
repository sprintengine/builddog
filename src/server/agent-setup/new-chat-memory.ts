import type { NewChatMemory } from '../../../packages/studio-protocol/src/public'
import type { AgentLaunchSettings, AgentLaunchSettingsPatch } from '../../shared/launch-settings'
import { newChatMemoryKey, newChatWorktreeFor } from '../../shared/new-chat-memory'

// What each project's New chat remembers on the machine that runs its chats
// (owner ruling 2026-12-03): where its Worktree switch was last left. Read and
// written over the Studio protocol (`newChatMemory.*`) by every client alike,
// the desktop's own window, a paired desktop and the phone, and kept in the
// launch settings (`projectNewChatWorktree`), so all of them open a new chat
// in the project with the switch in the same place.

export type StudioNewChatMemory = {
  get(folder: string): NewChatMemory
  set(folder: string, worktree: boolean): NewChatMemory
}

export type StudioNewChatMemoryDeps = {
  settings: {
    get(): AgentLaunchSettings
    update(patch: AgentLaunchSettingsPatch, actor: 'ui' | 'system'): unknown
  }
  /** The project a folder there belongs to, as the workspace records say (a worktree's is its repository's). */
  projectRootOf: (folder: string) => string | null
}

export function createStudioNewChatMemory(deps: StudioNewChatMemoryDeps): StudioNewChatMemory {
  /** The project a folder belongs to: its workspace's, else the folder itself. */
  const projectOf = (folder: string): string =>
    newChatMemoryKey(deps.projectRootOf(folder)) ?? newChatMemoryKey(folder) ?? folder

  return {
    get(folder) {
      const projectRoot = projectOf(folder)
      return { projectRoot, worktree: newChatWorktreeFor(deps.settings.get().projectNewChatWorktree, projectRoot) }
    },
    set(folder, worktree) {
      const projectRoot = projectOf(folder)
      deps.settings.update({ projectNewChatWorktree: { [projectRoot]: worktree } }, 'ui')
      return { projectRoot, worktree }
    },
  }
}

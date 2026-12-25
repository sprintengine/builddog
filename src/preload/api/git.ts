import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'

// Saving a patch through the system's dialog. The rest of git is the Studio
// protocol's (renderer/src/studio/git.ts), as are the agents' worktrees
// (renderer/src/studio/worktrees.ts).
export const gitApi = {
  saveGitPatch: (repoRoot, patch, defaultFileName) => ipc.invoke('git:save-patch', repoRoot, patch, defaultFileName),
} satisfies Partial<ElectronApi>

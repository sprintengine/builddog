import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import {
  approvalFilePath,
  isApprovalPathInGitDirectory,
  isPathWithinApprovalRoot,
} from '../shared/conversation/approvalRules'

/**
 * Whether every one of these absolute paths is inside the workspace once the
 * links on the way to it are followed, and outside its git directory. The
 * rules and the permission modes compare paths as text, which cannot see that
 * a name inside the workspace is a link to somewhere else. This runs on the
 * machine that holds the files.
 *
 * A path that cannot be resolved is not inside, so a person is asked. The
 * workspace is resolved in the same way, so one that is itself reached through
 * a link still holds its own files.
 */
export async function reallyInWorkspace(paths: readonly string[], workspaceRoot: string): Promise<boolean> {
  if (paths.length === 0) return true
  try {
    const root = await realpath(workspaceRoot)
    for (const path of paths) {
      // A tool that tidies `link/../file` itself reaches the workspace's own
      // file, and one that hands it to the system reaches the file beside the
      // link's target. Both have to be inside.
      for (const spelling of new Set([path, resolve(path)])) {
        const real = approvalFilePath({ action: '', input: { path: await realPathOrWouldBe(spelling) } }, root)
        if (!real || !isPathWithinApprovalRoot(real, root) || isApprovalPathInGitDirectory(real, root)) return false
      }
    }
    return true
  } catch {
    return false
  }
}

/**
 * The real path of a file, or the one that it would have: a write may name a
 * file, and folders above it, that do not exist yet, so the nearest parent that
 * exists is resolved. A link whose target is missing is refused, because a
 * write through it makes a file at the target.
 */
async function realPathOrWouldBe(path: string): Promise<string> {
  const missing: string[] = []
  let at = path
  for (;;) {
    try {
      return join(await realpath(at), ...missing)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(at) === at) throw error
      const entry = await lstat(at).catch(() => null)
      if (entry) throw error
      missing.unshift(basename(at))
      at = dirname(at)
    }
  }
}

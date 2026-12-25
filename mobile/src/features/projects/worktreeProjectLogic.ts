// Which project a desktop workspace's folder belongs to, so a chat in one of
// the project's worktrees files under the project rather than under the
// worktree's own folder. Pure, so `node --test` pins the rule.
//
// New on the desktop starts a chat in a worktree of its own by default, cut
// from a pool (`pool-02`) or named for the chat (`chat-ab12`). Grouped by
// folder, every such chat founded a project of its own named after the slug.
// The desktop files them under the checkout they were cut from: by the
// workspace's recorded root where it has one, which its `workspace.list`
// sends as `worktree.projectFolder`, else by the path convention its
// worktrees are cut under, `<parent>/.builddog-worktrees/<repo>/<slug>`,
// whose project is `<parent>/<repo>` (`workspaceProjectRootOf` there). The
// phone does the same: the recorded root first, and the convention for a
// worktree that the desktop has no record of.

import { trimPath } from '../../../../src/shared/paths'
import { PROJECTLESS_CHATS_LABEL, projectlessScopeOf } from '../../../../src/shared/projectless-chats'
import { workspaceProjectRootOf } from '../../../../src/shared/worktree-paths'

/**
 * The project folder a workspace files under: the recorded root where the
 * desktop sent one, else its own folder, peeled out of every container it
 * sits in, so a worktree cut from a worktree files under the real project.
 */
export function projectFolderOf(folderPath: string | null, recordedRoot?: string | null): string | null {
  const folder = folderPath?.trim()
  if (!folder) return null
  return workspaceProjectRootOf({ folderPath: folder, worktree: { repoRoot: recordedRoot?.trim() || folder } })
}

/**
 * What a workspace's folder says about its project: the project's folder and
 * name, and the worktree's own name when the folder is one of the project's
 * worktrees rather than the project itself ("pool-02" under "multicode").
 *
 * A chat started without a project is filed under "No project", as the
 * desktop's sidebar files it, not under its own folder's name
 * (`2026-10-10-hello-ab12cd34`), which made every such chat a project of its
 * own in a colour of its own.
 */
export function workspaceProject(input: { folderPath: string | null; recordedRoot?: string | null }): {
  projectFolder: string | null
  projectName: string | null
  worktree: string | null
  projectless: boolean
} {
  const projectless = projectlessScopeOf(input.folderPath)
  if (projectless)
    return { projectFolder: projectless, projectName: PROJECTLESS_CHATS_LABEL, worktree: null, projectless: true }
  const projectFolder = projectFolderOf(input.folderPath, input.recordedRoot)
  if (!projectFolder || !input.folderPath)
    return { projectFolder: null, projectName: null, worktree: null, projectless: false }
  const own = comparablePath(input.folderPath) !== comparablePath(projectFolder)
  return {
    projectFolder,
    projectName: lastPathSegment(projectFolder),
    worktree: own ? lastPathSegment(input.folderPath) : null,
    projectless: false,
  }
}

/** A path as two spellings of one folder compare: forward slashes, no trailing one, lower case. */
export function comparablePath(path: string): string {
  return path.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase()
}

/** The folder's own name, which is what a person calls it. */
export function lastPathSegment(path: string | null): string | null {
  if (!path) return null
  const segment = trimPath(path).split(/[\\/]/u).pop()
  return segment || null
}

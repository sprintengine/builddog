import { join } from 'node:path'

import {
  CONVERSATION_ATTACHMENTS_DIRECTORY,
  CONVERSATION_TOOL_IMAGES_DIRECTORY,
} from '../../main/conversation-attachment-store'
import { CONVERSATION_PLANS_DIRECTORY } from '../../main/conversation-plan-store'
import { isMachinePath } from '../../shared/machine-paths'
import { isProjectlessChatsRoot } from '../../shared/projectless-chats'
import { workspaceProjectRootOf } from '../../shared/worktree-paths'

// The folders Studio knows: what a client that is not an owner (or an owner's
// connection held to known folders) may name on this machine. A chat's own
// folder, and the project it files under: a chat in a worktree (a pool slot,
// one New chat cut) runs beside its project, not inside it, and the project
// is one this machine lists (`workspaces.list`, a row's `worktree.projectFolder`)
// and starts chats in. For reading only, Studio's own stores of what chats sent
// and planned and the pictures their steps returned. A folder on an SSH
// machine is not on this disk and is no root here.

type Registry = {
  getRecords(): ReadonlyArray<{ folderPath?: string | null; worktree?: { repoRoot?: string } | null }>
}

/** The chats' folders and their projects on this disk: what such a client may change. */
export function workspaceFolders(registry: Registry): string[] {
  const folders = new Set<string>()
  for (const record of registry.getRecords()) {
    const folder = record.folderPath?.trim()
    if (!folder || isMachinePath(folder)) continue
    folders.add(folder)
    // The project the chat files under, as this machine's own sidebar and
    // New chat file it; "No project" is a root of many chats' folders, not one.
    const project = workspaceProjectRootOf(record)
    if (project && !isMachinePath(project) && !isProjectlessChatsRoot(project)) folders.add(project)
  }
  return [...folders]
}

/**
 * The projects alone, without the chats' own folders: where a paired device
 * may move a chat. A chat's folder is not a project to move another chat
 * into (another chat's worktree, which its pool takes back; a folder of a
 * chat started without a project).
 */
export function projectFolders(registry: Registry): string[] {
  const projects = new Set<string>()
  for (const record of registry.getRecords()) {
    const folder = record.folderPath?.trim()
    if (folder && isMachinePath(folder)) continue
    const project = workspaceProjectRootOf(record)
    if (project && !isMachinePath(project) && !isProjectlessChatsRoot(project)) projects.add(project)
  }
  return [...projects]
}

/** Every folder such a client may read in. */
export function knownFolders(registry: Registry, dataDir: string): string[] {
  return [
    ...workspaceFolders(registry),
    join(dataDir, CONVERSATION_ATTACHMENTS_DIRECTORY),
    join(dataDir, CONVERSATION_PLANS_DIRECTORY),
    join(dataDir, CONVERSATION_TOOL_IMAGES_DIRECTORY),
  ]
}

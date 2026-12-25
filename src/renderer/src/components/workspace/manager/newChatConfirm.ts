import type { ExecutionHostId } from '../../../../../shared/execution-host'
import { workspaceProjectRootOf } from '../../../../../shared/worktree-paths'
import { isMachinePath } from '../../../../../shared/machine-paths'
import { isProjectlessChatsRoot } from '../../../../../shared/projectless-chats'
import type { WorkspaceId, WorkspaceWorktree } from '../../../../../shared/workspace'
import type { NewChatWorktreeResult, PendingNewChatWorktree } from '../../../utils/newChatWorktree'
import type { AgentComposerConfirm } from '../agentComposer/useAgentComposer'

// What the New chat door's confirm does once the machine it stands on is
// known: make the folder the chat needs (an extension's project, a worktree),
// start the kind of chat that was picked, count it as a use of its project,
// and close the door unless ⌘⏎ asked to stay.
//
// Store-free, so every kind is tested without a window: WorkspaceManager hands
// in the start, which persists the remembered pick and seeds the solo workspace.

/** What the composer picked, the machine New chat stands on, and the layout template it opens the chat on. */
export type NewChatDoorConfirm = AgentComposerConfirm & { hostId?: ExecutionHostId | null; layoutTemplateId?: string }

export type NewChatConfirmRequest = {
  confirm: NewChatDoorConfirm
  /** The project the door was scoped to, or the one its selector picked. */
  scopedFolder: string | null
  startupPrompt?: string
  extension?: NewChatExtension
  /** A chat's staged images, sent as images with `startupPrompt`. */
  startupImages?: string[]
  /** A chat's files attached by path, sent as its first message's `files`. */
  startupFiles?: string[]
  /** ⌘⏎: the chat starts out of sight and New chat stays up for the next one. */
  background?: boolean
}

/** Where one chat starts, and what it starts with. */
export type NewChatStart = Pick<
  NewChatConfirmRequest,
  'startupPrompt' | 'startupImages' | 'startupFiles' | 'background'
> & {
  /** The chat's folder: its worktree when it has one, null while `pendingWorktree` is being made. */
  folderPath: string | null
  worktree?: WorkspaceWorktree
  /** Opened before its worktree: no folder yet, and this on its agent. */
  pendingWorktree?: PendingNewChatWorktree
}

/**
 * The extension a chat starts by making: its id, and the folder the person
 * picked for it — absent, it gets a new folder of its own in the extensions
 * home.
 */
export type NewChatExtension = { id: string; folder?: string }

export type NewChatConfirmHost = {
  /** The extension's own folder, made or found, or null after saying why. */
  makeExtension: (extension: NewChatExtension, startupPrompt: string) => Promise<string | null>
  makeWorktree: (scopedFolder: string | null, requestedName: string) => Promise<NewChatWorktreeResult>
  /**
   * A new folder for one chat started without a project, named after the
   * words it starts with — or null after saying why it could not be made.
   */
  makeProjectlessFolder: (startupPrompt: string | undefined) => Promise<string | null>
  /**
   * The worktree made for this chat while New chat was open, when it is
   * already made (utils/newChatWorktree.ts's reservation), or null.
   */
  takeReadyWorktree?: (
    scopedFolder: string,
    requestedName: string,
  ) => Extract<NewChatWorktreeResult, { ok: true }> | null
  start: (confirm: NewChatDoorConfirm, start: NewChatStart) => WorkspaceId | null
  /** Make the worktree a chat opened with `pendingWorktree` is waiting on. */
  prepareWorktree: (workspaceId: WorkspaceId) => void
  /**
   * Name a chat after its first message before that message is sent, as the
   * send itself would (store/generatedWorkspaceTitle.ts): the heuristic title
   * at once, which locks the name, and the model-written one when it comes.
   */
  titleFromPrompt: (workspaceId: WorkspaceId, prompt: string) => void
  /** A use of the project, which the project pickers order by (shared/project-frecency.ts). */
  recordProjectUse: (folderPath: string) => void
  closePanel: () => void
  /** Say why nothing started: the folder is another machine's (an SSH machine's `ssh://…`). */
  refuseElsewhere: (folderPath: string) => void
}

/** Answers the chat it created, or null when it created none (each refusal says why). */
export async function confirmNewChatWith(
  host: NewChatConfirmHost,
  request: NewChatConfirmRequest,
): Promise<WorkspaceId | null> {
  const { confirm, scopedFolder, startupPrompt, extension, background } = request
  const { startupImages, startupFiles } = request
  const start = { startupPrompt, startupImages, startupFiles, background }
  // A folder on an SSH machine or a paired desktop is that machine's: a chat there is created
  // there, by its address, from New chat with that machine picked. This
  // computer never keeps a record of one, which nothing would run (no row,
  // sends refused, a terminal in a folder not on this disk). The door stays
  // open with the draft.
  if (!extension && scopedFolder && isMachinePath(scopedFolder)) {
    host.refuseElsewhere(scopedFolder)
    return null
  }
  // No project — picked, or none chosen at all — is still somewhere: a folder
  // of the chat's own, made now, so an agent never starts in whatever
  // directory the app itself happens to run from. There is no repository
  // there, so no worktree either; the door does not offer one.
  if (!extension && (!scopedFolder?.trim() || isProjectlessChatsRoot(scopedFolder))) {
    const folderPath = await host.makeProjectlessFolder(startupPrompt)
    if (!folderPath) return null
    // Not a use of any project, so the pickers' ordering is left alone.
    const created = host.start(confirm, { ...start, folderPath })
    if (!background) host.closePanel()
    return created
  }
  // Made while the person typed: the chat starts in it like any other, below.
  const readyWorktree =
    !extension && confirm.kind !== 'terminal' && confirm.worktree && scopedFolder
      ? (host.takeReadyWorktree?.(scopedFolder, confirm.worktree.name) ?? null)
      : null
  // A chat agent asked for a worktree opens at once, before the worktree
  // exists: the seconds the worktree takes are spent in the chat, which shows
  // its prompt waiting and says what it is waiting on, not on New chat with
  // nothing moving. It has no folder until the worktree lands, so nothing in it
  // can start in the checkout the person asked to keep clean
  // (utils/newChatWorktree.ts).
  if (!extension && confirm.kind === 'conversation' && confirm.worktree && scopedFolder && !readyWorktree) {
    const projectFolder = workspaceProjectRootOf({ folderPath: scopedFolder }) ?? scopedFolder
    const created = host.start(confirm, {
      ...start,
      folderPath: null,
      worktree: { repoRoot: projectFolder },
      pendingWorktree: {
        name: confirm.worktree.name,
        projectFolder,
        ...(confirm.hostId ? { hostId: confirm.hostId } : {}),
      },
    })
    if (created) {
      host.prepareWorktree(created)
      host.recordProjectUse(projectFolder)
      // Its message waits on the worktree, so the chat is named from it now
      // rather than reading "Chat" in the header and the sidebar until it is
      // sent. The name is locked by it, so the send names nothing again.
      if (startupPrompt?.trim()) host.titleFromPrompt(created, startupPrompt)
    }
    if (!background) host.closePanel()
    return created
  }
  // An agent asked for a worktree starts IN it: the folder becomes the
  // worktree and the marker rides along. A worktree that cannot be made
  // leaves the door open with the diagnostic, never a chat in the checkout.
  let folderPath = scopedFolder
  let worktree: WorkspaceWorktree | undefined
  // An extension starts in a folder of its own — the one picked, or a new one
  // in the extensions home — made from the SDK's template before the chat
  // (which needs the skill the scaffold puts there). One already holding an
  // extension is carried on as it is. A project that cannot be made leaves
  // the door open, with why. The door's project plays no part.
  if (extension) {
    const made = await host.makeExtension(extension, startupPrompt ?? '')
    if (!made) return null
    folderPath = made
  } else if ((confirm.kind === 'general' || confirm.kind === 'conversation') && confirm.worktree) {
    const made = readyWorktree ?? (await host.makeWorktree(scopedFolder, confirm.worktree.name))
    if (!made.ok) return null
    folderPath = made.folderPath
    worktree = made.worktree
  }
  // MCP picks were synced into the workspace's CLI config on pick
  // (SkillsAndMcpsPicker), so the start has nothing to route: the agent starts
  // in the workspace and finds them there.
  const created = host.start(confirm, { ...start, folderPath, worktree })
  // Every chat started here is a use of its project, whatever kind it is: the
  // folder the picker offered, which for a chat with Worktree on is the
  // checkout its worktree was cut from, and for an extension its own folder,
  // so the pickers offer it the next time.
  const usedFolder = worktree?.repoRoot ?? (extension ? folderPath : scopedFolder)
  if (created && usedFolder) host.recordProjectUse(usedFolder)
  // ⌘⏎ stays on New chat; the panel empties itself for the next one.
  if (!background) host.closePanel()
  return created
}

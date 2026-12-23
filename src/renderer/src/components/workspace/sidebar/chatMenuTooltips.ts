// What each item of a chat's right-click menu does, said on hover and on
// keyboard focus (owner request 2026-10-21: every item explains itself). One
// table for both menus, a chat of this computer's and another environment's
// (a paired desktop's, an SSH machine's, a WSL distribution's), so the two say
// the same thing about the same item, and a new item is one more entry here.
//
// `where` says whose the chat is. This computer's is `local`; another
// environment's is `environment`, and `marks` says whether that environment
// keeps the row menu's star, colour, sleep and Auto-settle (`chat-lifecycle`):
// where it does they are written there, and where it does not a chat opened
// here keeps them on this computer only. An item that works differently on
// another environment's chat says so in a few words; the menu is no place for
// a paragraph (owner ruling 2026-11-15). The two menus become one when this
// computer's chats are read from its own Studio like any other environment's.

import type { HighlightColor } from '../../../../../shared/workspace'
import { getHighlightSwatch } from '../../../utils/highlight'
import { hostPlatform } from '../../../clientCapabilities'
import type { MeshConversationManage } from '../../../../../shared/tailnet-mesh'
import { copy } from '../../../../../shared/copy'

export type ChatMenuPlace =
  | { kind: 'local' }
  | {
      kind: 'environment'
      machineName: string
      marks: boolean
      /** What of the chat's management its machine takes from here; none when absent. */
      manage?: MeshConversationManage
    }

const LOCAL: ChatMenuPlace = { kind: 'local' }

const words = copy.workspace.sidebar.chatMenuTooltips

/**
 * Where a star or colour set from this menu is kept, for another environment's
 * chat: undefined for this computer's own chat, the machine's name where that
 * machine keeps it, and null where it is kept on this computer only.
 */
function markKept(where: ChatMenuPlace): string | null | undefined {
  if (where.kind === 'local') return undefined
  return where.marks ? where.machineName : null
}

function fileManager(): string {
  const platform = hostPlatform()
  // not-copy: the name of the macOS file manager, which stays as Apple spells it.
  if (platform === 'darwin') return 'Finder'
  // not-copy: the name of the Windows file manager, which stays as Microsoft spells it.
  if (platform === 'win32') return 'Explorer'
  return words.yourFileManager
}

export const chatMenuTooltips = {
  open: (where: ChatMenuPlace = LOCAL) =>
    where.kind === 'local' ? words.openThisChat : words.followHere(where.machineName),
  markUnread: (_where: ChatMenuPlace = LOCAL) => words.markLatestReplyUnread,
  rename: (where: ChatMenuPlace = LOCAL) =>
    where.kind === 'local' || where.manage?.rename ? words.renameThisChat : words.renameOnThisComputerOnly,
  regenerateTitle: () => words.nameItAgain,
  newChat: (projectless: boolean, where: ChatMenuPlace = LOCAL) =>
    projectless
      ? words.newChatWithNoProject
      : where.kind === 'environment'
        ? words.newChatInThisProjectOn(where.machineName)
        : words.newChatInThisProject,
  reveal: () => words.showFolderIn(fileManager()),
  /** Why Reveal folder is off: the folder is on another machine, or gone. */
  revealUnavailable: (where: ChatMenuPlace) =>
    where.kind === 'environment' ? words.folderIsOn(where.machineName) : words.folderNoLongerExists,
  copyLink: (_where: ChatMenuPlace = LOCAL) => words.copyALinkToThisChat,
  moveToNewWindow: (_where: ChatMenuPlace = LOCAL) => words.openInItsOwnWindow,
  moveToMainWindow: (_where: ChatMenuPlace = LOCAL) => words.moveBackToTheMainWindow,
  star: (starred: boolean, where: ChatMenuPlace = LOCAL) => words.star(starred, markKept(where)),
  stopWatching: (pullRequest: number, _where: ChatMenuPlace = LOCAL) => words.stopWatchingPr(pullRequest),
  schedule: (paused: boolean) => (paused ? words.resumeTheSchedule : words.pauseTheSchedule),
  settle: (working: boolean, _where: ChatMenuPlace = LOCAL) =>
    working ? words.waitsForTheAgentsToFinish : words.putAwayAndStopItsAgents,
  unsettle: () => words.bringBackToTheList,
  snooze: (working: boolean, _where: ChatMenuPlace = LOCAL) =>
    working ? words.waitsForTheAgentsToFinish : words.hideUntilATimeYouPick,
  snoozeUntil: (label: string, whenLabel: string) => words.until(label, whenLabel),
  wake: (_where: ChatMenuPlace = LOCAL) => words.bringBackToTheListNow,
  // conversation-move.ts: the chat's sessions end, its history goes along,
  // and its agent starts in the new folder on the next turn.
  moveToProject: (working: boolean, where: ChatMenuPlace = LOCAL) =>
    working
      ? words.waitsForTheAgentsToFinish
      : where.kind === 'environment'
        ? words.fileUnderAnotherProjectOn(where.machineName)
        : words.fileUnderAnotherProject,
  continueOnAnotherMachine: (possible: boolean) =>
    possible ? words.continueOnAnotherMachine : words.noOtherMachineHasIt,
  continueOn: (machineName: string) => words.continueOn(machineName),
  moveTo: (project: string, _where: ChatMenuPlace = LOCAL) => words.moveTo(project),
  movedAlready: () => words.itIsInThisProject,
  moveInWorktree: () => words.worksInAWorktree,
  moveElsewhere: () => words.runsOnAnSshMachine,
  // Main's rest sweep (`shouldAutoSettleWorkspace`): its quiet days, counted
  // from a wake, held while a pull request is open; or its pull requests
  // merging; never a starred, snoozed, open, working or waiting chat. The
  // pull request halves are settings, both on by default.
  autoSettle: (_where: ChatMenuPlace = LOCAL, days = 3) => words.settleAfter(days),
  // Studio's own compaction before a cache expires (conversation-auto-compact.ts):
  // idle, Claude only, at least 100k tokens, a minute or five before expiry.
  // A chat left to the default follows Settings ▸ Agents until switched here.
  autoCompact: (claude: boolean, _where: ChatMenuPlace = LOCAL, byDefault = false) =>
    claude ? words.compactWhileIdle(byDefault) : words.claudeChatsOnly,
  highlight: (color: HighlightColor | null, where: ChatMenuPlace = LOCAL) =>
    words.highlight(color === null ? null : getHighlightSwatch(color).label, markKept(where)),
  typeAction: (label: string) => label,
  // Settings ▸ Settled chats deletes the same way (useDeleteSettledChats).
  deleteSettled: (where: ChatMenuPlace = LOCAL) =>
    where.kind === 'environment' ? words.deleteChatAndHistoryOn(where.machineName) : words.deleteChatAndHistory,
} as const

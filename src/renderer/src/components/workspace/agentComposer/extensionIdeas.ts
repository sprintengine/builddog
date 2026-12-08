// The ideas the New chat door offers in extension mode, one for each surface
// an extension can add (the SDK's templates, packages/extension-sdk/templates), so
// the cards together show what the SDK reaches.
//
// A card starts nothing. Choosing one puts its `prompt` in the box as it is,
// for the person to change before they send it: the words are theirs from
// then on, so each one reads as a person would put it, first person, with the
// surface named.

import { copy } from '../../../../../shared/copy'

export type ExtensionIdea = {
  id: string
  /** What the idea adds to Studio, in the words the SDK's surface table uses. */
  surface: string
  title: string
  /** One line under the title. */
  description: string
  /** What goes in the box. */
  prompt: string
}

export const EXTENSION_IDEAS: readonly ExtensionIdea[] = [
  {
    id: 'surface-panel',
    surface: 'Panel',
    title: copy.workspace.agentComposer.extensionIdeas.sharedReleaseChecklist,
    description: copy.workspace.agentComposer.extensionIdeas.aChecklistEveryWindowSees,
    prompt:
      'A release checklist as a surface panel, so that my desktop window, a paired window and a browser tab all see the same ticks, with a drawer for the notes of each step.',
  },
  {
    id: 'top-bar-item',
    surface: copy.workspace.agentComposer.extensionIdeas.topBar,
    title: copy.workspace.agentComposer.extensionIdeas.pRReviewBadge,
    description: copy.workspace.agentComposer.extensionIdeas.aCountOfThePRs,
    prompt: copy.workspace.agentComposer.extensionIdeas.aTopBarBadgeCounting,
  },
  {
    id: 'mcp-tools',
    surface: copy.workspace.agentComposer.extensionIdeas.mCPTools,
    title: copy.workspace.agentComposer.extensionIdeas.toolsForMyIssueTracker,
    description: copy.workspace.agentComposer.extensionIdeas.letAnyAgentSearchAnd,
    prompt: copy.workspace.agentComposer.extensionIdeas.mCPToolsAnyAgentCan,
  },
  {
    id: 'door',
    surface: copy.workspace.agentComposer.extensionIdeas.pageInExtensions,
    title: copy.workspace.agentComposer.extensionIdeas.releaseDashboard,
    description: copy.workspace.agentComposer.extensionIdeas.openPRsAndCIStatus,
    prompt: copy.workspace.agentComposer.extensionIdeas.aFullPageOpenedFrom,
  },
  {
    id: 'backlog-action',
    surface: copy.workspace.agentComposer.extensionIdeas.backlogAction,
    title: copy.workspace.agentComposer.extensionIdeas.breakItDown,
    description: copy.workspace.agentComposer.extensionIdeas.splitABacklogItemInto,
    prompt: copy.workspace.agentComposer.extensionIdeas.aBacklogItemActionThat,
  },
  {
    id: 'panel',
    surface: copy.workspace.agentComposer.extensionIdeas.panel,
    title: copy.workspace.agentComposer.extensionIdeas.sketchPad,
    description: copy.workspace.agentComposer.extensionIdeas.drawDiagramsOnThisDesktop,
    prompt: copy.workspace.agentComposer.extensionIdeas.aSketchPadPanel,
  },
  {
    id: 'hook-guard',
    surface: copy.workspace.agentComposer.extensionIdeas.agentHooks,
    title: copy.workspace.agentComposer.extensionIdeas.guardForAgentCommands,
    description: copy.workspace.agentComposer.extensionIdeas.refuseRiskyCommandsBefore,
    prompt: copy.workspace.agentComposer.extensionIdeas.aGuardThatRefusesAny,
  },
  {
    id: 'editor',
    surface: copy.workspace.agentComposer.extensionIdeas.editor,
    title: copy.workspace.agentComposer.extensionIdeas.envFileForm,
    description: copy.workspace.agentComposer.extensionIdeas.editEnvFilesAsAForm,
    prompt: copy.workspace.agentComposer.extensionIdeas.anEditorThatOpensEnv,
  },
  {
    id: 'file-action',
    surface: copy.workspace.agentComposer.extensionIdeas.filesAction,
    title: copy.workspace.agentComposer.extensionIdeas.explainThisFile,
    description: copy.workspace.agentComposer.extensionIdeas.aChatThatWalksThrough,
    prompt: copy.workspace.agentComposer.extensionIdeas.aFilesActionThatOpens,
  },
  {
    id: 'chat-companion',
    surface: copy.workspace.agentComposer.extensionIdeas.chats,
    title: copy.workspace.agentComposer.extensionIdeas.secondOpinionReviewer,
    description: copy.workspace.agentComposer.extensionIdeas.reviewsWhatAnotherChatChanged,
    prompt: copy.workspace.agentComposer.extensionIdeas.whenAChatFinishesStart,
  },
  {
    id: 'settings-section',
    surface: copy.workspace.agentComposer.extensionIdeas.settings,
    title: copy.workspace.agentComposer.extensionIdeas.commitConventions,
    description: copy.workspace.agentComposer.extensionIdeas.aSettingsSectionForYour,
    prompt: copy.workspace.agentComposer.extensionIdeas.aSettingsSectionWhereI,
  },
  {
    id: 'blank',
    surface: copy.workspace.agentComposer.extensionIdeas.command,
    title: copy.workspace.agentComposer.extensionIdeas.copyBranchLink,
    description: copy.workspace.agentComposer.extensionIdeas.aPaletteCommandThatCopies,
    prompt: copy.workspace.agentComposer.extensionIdeas.aCommandInThePalette,
  },
  {
    id: 'agent-kit',
    surface: copy.workspace.agentComposer.extensionIdeas.skillsAndMCP,
    title: copy.workspace.agentComposer.extensionIdeas.releaseNotesKit,
    description: copy.workspace.agentComposer.extensionIdeas.aSkillAndAServerForReleaseNotes,
    prompt: copy.workspace.agentComposer.extensionIdeas.aSkillThatWritesRelease,
  },
]

/** How many show before "Show all": four, each a different surface, a panel first. */
export const EXTENSION_IDEAS_FIRST = 4

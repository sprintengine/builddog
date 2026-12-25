// The ideas the New chat door offers in extension mode, one for each surface
// an extension can add (the SDK's templates, packages/extension-sdk/templates), so
// the cards together show what the SDK reaches.
//
// A card starts nothing. Choosing one puts its `prompt` in the box as it is,
// for the person to change before they send it: the words are theirs from
// then on, so each one reads as a person would put it, first person, with the
// surface named.

import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.extensionIdeas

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
    surface: words.panel,
    title: words.sharedReleaseChecklist,
    description: words.aChecklistEveryWindowSees,
    prompt: words.aReleaseChecklistPanel,
  },
  {
    id: 'top-bar-item',
    surface: words.topBar,
    title: words.pRReviewBadge,
    description: words.aCountOfThePRs,
    prompt: words.aTopBarBadgeCounting,
  },
  {
    id: 'mcp-tools',
    surface: words.mCPTools,
    title: words.toolsForMyIssueTracker,
    description: words.letAnyAgentSearchAnd,
    prompt: words.mCPToolsAnyAgentCan,
  },
  {
    id: 'door',
    surface: words.pageInExtensions,
    title: words.releaseDashboard,
    description: words.openPRsAndCIStatus,
    prompt: words.aFullPageOpenedFrom,
  },
  {
    id: 'panel',
    surface: words.panel,
    title: words.sketchPad,
    description: words.drawDiagramsOnThisDesktop,
    prompt: words.aSketchPadPanel,
  },
  {
    id: 'hook-guard',
    surface: words.agentHooks,
    title: words.guardForAgentCommands,
    description: words.refuseRiskyCommandsBefore,
    prompt: words.aGuardThatRefusesAny,
  },
  {
    id: 'speech-provider',
    surface: words.dictation,
    title: words.myOwnSpeechServer,
    description: words.dictateWithASpeechServer,
    prompt: words.aSpeechProviderThatSends,
  },
  {
    id: 'editor',
    surface: words.editor,
    title: words.envFileForm,
    description: words.editEnvFilesAsAForm,
    prompt: words.anEditorThatOpensEnv,
  },
  {
    id: 'file-action',
    surface: words.filesAction,
    title: words.explainThisFile,
    description: words.aChatThatWalksThrough,
    prompt: words.aFilesActionThatOpens,
  },
  {
    id: 'chat-companion',
    surface: words.chats,
    title: words.secondOpinionReviewer,
    description: words.reviewsWhatAnotherChatChanged,
    prompt: words.whenAChatFinishesStart,
  },
  {
    id: 'settings-section',
    surface: words.settings,
    title: words.commitConventions,
    description: words.aSettingsSectionForYour,
    prompt: words.aSettingsSectionWhereI,
  },
  {
    id: 'blank',
    surface: words.command,
    title: words.copyBranchLink,
    description: words.aPaletteCommandThatCopies,
    prompt: words.aCommandInThePalette,
  },
  {
    id: 'agent-kit',
    surface: words.skillsAndMCP,
    title: words.releaseNotesKit,
    description: words.aSkillAndAServerForReleaseNotes,
    prompt: words.aSkillThatWritesRelease,
  },
]

/** How many show before "Show all": four, each a different surface, a panel first. */
export const EXTENSION_IDEAS_FIRST = 4

import { useMachineNamer } from '../../../hooks/useMachineIdentity'
import { windowPolicyAllows } from '../../../studio/policyFeatures'
import { machineRouteOfPath, paneSpellingOf } from '../../../../../shared/machine-spelling'
import {
  browseEnvironment,
  environmentAgentAvailability,
  environmentFolderIsRepository,
  listEnvironmentFolders,
  environmentProviderSource,
  environmentWorkspaceCheckout,
  type EnvironmentBrowse,
} from '../../../studio/environmentDiscovery'
import { environmentCommandId, WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../../studio/environmentStudio'
import { useListedMachines } from '../../../hooks/useEnvironments'
import {
  environmentOnThisComputer,
  environmentRouteOf,
  orderEnvironmentsForPicking,
  type EnvironmentEntry,
} from '../../../../../shared/environments'
import { environmentStatus } from '../../../../../../packages/client-runtime/src/environments/environmentStatus'
import {
  createPairedScheduledAgent,
  pairedScheduledAgentAction,
  updatePairedScheduledAgent,
} from '../../../studio/pairedSchedules'
import React from 'react'
import type { AgentCli, CliPermissionPreset, WorkspaceSkill } from '../../../../../shared/electron-api'
import type { MeshNewChatWorktree } from '../../../../../shared/tailnet-mesh'
import { CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID, type ChatLayoutRow } from '../../../../../shared/workspace'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { sameRepository, type RepositoryIdentity } from '../../../../../shared/repository-identity'
import { folderIdentityKey, useFolderRepositoryIdentities } from '../useFolderRepositoryIdentities'
import { ExtensionsGlyph, GitBranchGlyph } from '../../AppIcons'
import {
  distroOfHostId,
  executionHostLabel,
  hostIdToRecord,
  isWslHostId,
  LOCAL_HOST_ID,
  wslHostId,
  type ExecutionHostId,
} from '../../../../../shared/execution-host'
import { distroOfUncPath, isWindowsPath, projectFolderKey, toWslPath } from '../../../../../shared/host-paths'
import type { AgentCliAvailabilityMap } from '../../../../../shared/electron-api'
import { useFileDropTarget } from '../../../hooks/useFileDropTarget'
import { FolderIdentityIcon } from '../FolderIdentityIcon'
import { useProjectColor } from '../../../hooks/useProjectColors'
import { projectColorKey } from '../../../utils/projectColor'
import { resolveSkillMentionPrefix } from '../../../../../shared/skill-invocation'
import { isProjectlessChatsRoot, PROJECTLESS_CHATS_LABEL } from '../../../../../shared/projectless-chats'
import { workspaceProjectRootOf } from '../../../../../shared/worktree-paths'
import { composerTokenAt } from '../../../../../shared/conversation/composerTrigger'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ContainerHost } from '../../../../../shared/containers'
import {
  dataTransferHasDroppableFiles,
  filesFromDataTransfer,
  pastedImagePaths,
  pathsForPathlessFiles,
  quotePromptPath as quotePath,
  readFileAsBase64,
  readPastedImagePaths,
  sortDroppedFiles,
  pasteCarriesWordsWithPictures,
  sortFiles,
  type DroppedFiles,
} from '../../../utils/imageFileTransfer'
import { chatRunsHere } from '../../../utils/attachedFiles'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { ComposerAttachmentStrip } from '../../panels/ComposerAttachmentStrip'
import { ComposerDropOverlay } from '../../panels/agentChat/ComposerDropOverlay'
import {
  attachmentRejection,
  MAX_ATTACHMENTS_PER_TURN,
  readImageAttachment,
} from '../../panels/agentChat/imageAttachments'
import { ComposerField, type ComposerFieldHandle, type ComposerKeyEvent } from '../../panels/agentChat/ComposerField'
import { basename, pathJoin } from '../../../utils/paths'
import { resolveWorkspaceWorktree } from '../../../utils/workspaceWorktree'
import {
  CloseIconButton,
  COMPOSER_SURFACE_CLASS,
  FOCUS_RING_WITHIN_EDITOR_CLASS,
  HiddenFileInput,
  EmptyState,
  GhostButton,
  InlineSkillPicker,
  LinkButton,
  SendButton,
  SendGlyph,
  StarGlyph,
  Tooltip,
  setCliPermissionPreset,
  useCliPermissionMode,
  useCliPermissionPreset,
  type InlineSkillPickerHandle,
} from '../../ui'
import { AttachmentChip } from '../../ui/AttachmentChip'
import { ExtensionIcon } from '../../ui/ExtensionIcon'
import { mcpIconSlug } from '../../ui/mcpIconSlug'
import { CliInstallCta } from '../cliInstallRoute'
import {
  SpawnPermissionFooter,
  chatPermissionModeOptions,
  usePermissionMenuShortcut,
  usePermissionModeOptions,
} from './spawnFooter'
import { EnginePickerChip } from './enginePicker'
import { cliOptionsByUse, recentSetupRows, storedRecentSetups, type ChatSetup } from './recentSetups'
import { ProjectScopePicker } from './ProjectScopePicker'
import {
  isRemoteNoProject,
  isRemoteTypedFolder,
  REMOTE_TYPED_FOLDER,
  remoteProjectMoved,
  remoteProjectOfFolder,
  type RemoteProject,
} from './remoteProjects'
import { type ProjectCloneRequest, type ProjectCloneResult } from './ProjectSourceMenu'
import {
  mergeDraftConnectors,
  newChatDraftHasContent,
  readNewChatDraft,
  writeNewChatDraft,
  type NewChatDraft,
  type NewChatDraftImage,
} from './newChatDraft'
import {
  heldTabDraft,
  holdTabLaunch,
  subscribeTabLaunches,
  tabLaunchStarting,
  updateTabDraft,
} from './newAgentTabLaunch'
import {
  bootComposerRect,
  bootComposerSeed,
  captureBootComposerSnapshot,
  claimBootComposer,
  dropBootComposerSnapshot,
} from './bootComposer'
import { showToast } from '../../../store/toastStore'
import { launchCommandLineKey, launchPreviewRequest, type LaunchCommandLineState } from './launchCommandLine'
import { drawSuggestions, newSuggestionSeed } from './suggestionBank'
import { WorktreeChip } from './WorktreeChip'
import { newChatWorktreePlaceKey, useNewChatWorktreeMemory } from './useNewChatWorktreeMemory'
import { KnowledgeBaseChip } from './KnowledgeBaseChip'
import { LayoutTemplateChip, LayoutTemplateChoiceContext, type LayoutTemplateChoice } from './LayoutTemplatePicker'
import { layoutTemplateById, openLayoutOfTemplate } from '../pane/layoutTemplates'
import { knowledgeBaseShown, useKnowledgeBase } from './KnowledgeBaseMenu'
import { ContainerChip } from './ContainerChip'
import { samePlace, useContainerMenu } from './ContainerMenu'
import { useNewChatWorktreeReservation } from './useNewChatWorktreeReservation'
import { readPickedSchedule, ScheduleFailureRow, SchedulePausedRow, ScheduleTag } from './schedule/SchedulePicker'
import type { ScheduleMenuModel } from './schedule/ScheduleMenu'
import { useScheduledAgentsPause } from '../../../store/scheduledAgentsStore'
import { setScheduledAgentPaused } from '../../../utils/scheduledAgentsPause'
import { ComposerTray, ComposerTrayRow } from '../../panels/agentChat/composerTray'
import { PROMPT_STASH_COMMAND, usePromptStash } from '../../panels/agentChat/promptStashPicker'
import { StartAsGlyph, startAsLabel, type StartAs } from './ComposerOptionsMenu'
import { ComposerPlusMenu } from './ComposerPlusMenu'
import { useFocusSuccessor, type FocusSuccession } from './useFocusSuccessor'
import { FixedMachineLine, MachineScopePicker } from './MachineScopePicker'
import { ExtensionIdeaCard } from './NewChatCards'
import { ContainerSetupLines } from './ContainerSetupLines'
import { NewChatGreeting } from './NewChatGreeting'
import { useTypedSuggestion } from './typedSuggestion'
import {
  browseOf,
  defaultNewChatHostId,
  hostRefusesFolder,
  lastTypedFolders,
  machineAvailabilityOf,
  machineBrowseStale,
  machineCopyOf,
  machineFolderBrowseOf,
  rememberedEnvironment,
  remoteListingOf,
  remoteTargetAnswered,
  typedFolderProblem,
  type MachineBrowseEntry,
  type RemoteAsked,
  type RemoteSeed,
} from './newChatMachines'
import {
  rememberBrowse,
  rememberCheckout,
  rememberClis,
  rememberFolderIdentity,
  rememberMachines,
  savedBrowses,
  savedCheckout,
  savedClis,
  savedFolderIdentity,
  savedMachines,
} from './newChatMachineCache'
import { MachineFolders, RemoteProjectPicker, type RemoteTargetState } from './RemoteProjectPicker'
import { machineProjectSources, machineSourcePage, type MachineProjectSources } from './machineProjectSources'
import { localAgentModelScope } from './agentReportedModels'
import { remoteScheduleActionWords } from '../sidebar/useRemoteScheduledAgents'
import { ComposerStrip } from './ComposerStrip'
import { FrontTruncatedText } from '../../ui/FrontTruncatedText'
import { ScheduledRuns } from './schedule/ScheduledRuns'
import type { ScheduledRunEntry } from '../../../utils/scheduledAgentRuns'
import { ExtensionFolderChip, ExtensionNameChip } from './ExtensionNameChip'
import { EXTENSION_IDEAS, EXTENSION_IDEAS_FIRST, type ExtensionIdea } from './extensionIdeas'
import {
  extensionIdFromName,
  extensionIdProblem,
  type ExtensionScaffoldTargetState,
} from '../../../../../shared/extension-scaffold'
import { ScheduleSlashPicker, type ScheduleSlashPickerHandle } from './schedule/ScheduleSlashPicker'
import { CHAT_COMPOSER_PLACEHOLDER } from './composerPlaceholder'
import { localTimeZone } from './schedule/scheduleEditor'
import { sendTimeWords } from './schedule/sendTime'
import { rememberSchedule } from './schedule/recentSchedules'
import { selectModuleEnabled } from '../../../modules'
import {
  DEFAULT_SCHEDULED_AGENT_CRON,
  type ScheduledAgentDraft,
  type ScheduledAgentFile,
  type ScheduledAgentLayoutTemplate,
  type ScheduledAgentView,
  type ScheduledAgentsPause,
} from '../../../../../shared/scheduled-agents'
import {
  CONVERSATION_DEFAULT_MODEL_ID,
  conversationPermissionPresetRefusals,
  conversationProviderForCli,
} from '../../../../../shared/conversation-harness'
import {
  rowMatchesSelection,
  useAgentComposer,
  type AgentComposerConfirm,
  type AgentComposerConnector,
  type AgentComposerSelection,
} from './useAgentComposer'
import { clientSupports } from '../../../clientCapabilities'
import { keydownMatchesKeybindings } from '../../../commands/commandDispatcher'
import { getEffectiveKeybindings, platformKeybindingsFromApiPlatform } from '../../../commands/effectiveKeybindings'
import { renderKeybinding } from '../../../commands/keybindings'
import { DictationButton } from '../../panels/agentChat/dictation/DictationButton'
import { dictationUnsupportedReason, newChatDictationTarget } from '../../panels/agentChat/dictation/dictationReach'
import { useDictation, type DictationBinding, type DictationHome } from '../../panels/agentChat/dictation/useDictation'
import { useEnvironmentConversationTransport } from '../../panels/agentChat/environmentChat'
import { localConversationTransport } from '../../panels/agentChat/conversationTransport'
import {
  DICTATE_COMMAND,
  PERMISSION_MENU_COMMAND,
  registerNewChatComposer,
} from '../../panels/agentChat/mountedChatViews'
import { isImeKey } from '../../../utils/imeKey'
import { preloadAgentPanelChunks } from '../../panels/agentPanelChunks'
import { filesApi } from '../../../studio/files'
import { gitApi } from '../../../studio/git'
import { extensionsApi, windowHasStudio } from '../../../studio/extensions'
import { schedulesApi } from '../../../studio/schedules'
import type { ScheduleFileSource, ScheduleFilesEdit } from '../../../studio/scheduleUploads'
import type { RemoteExtensionsPlace } from './SkillsAndMcpsPicker'
import { RemoteInlineSkillPicker } from '../../panels/agentChat/composerContextPicker'
import { FileTypeGlyph } from '../../ui/FileTypeGlyph'
import { copy as appCopy } from '../../../../../shared/copy'
import { useSizeAttributes, type SizeAttributes } from '../../../hooks/useSizeAttributes'
import { newChatWorktreeName } from '../../../../../shared/new-chat-memory'

export type NewAgentLaunch = AgentComposerConfirm & {
  /** The agent's startup prompt. Empty means "start with nothing typed". */
  prompt: string
  /**
   * A chat's staged images, as the files on this computer that hold them: its
   * first message carries them as images. A terminal agent has none here — its
   * images are typed into `prompt` as paths.
   */
  images?: string[]
  /**
   * A chat's files attached by path, as their paths on this computer: its
   * first message carries them as its `files`. Only for a chat on this
   * computer; anywhere else they are typed into `prompt`.
   */
  files?: string[]
  /**
   * The machine on this computer the new chat runs on (the door's dropdown):
   * absent where the surface offers no choice (the tab strip's "+", which
   * spawns into a workspace whose machine is already fixed).
   */
  hostId?: ExecutionHostId
  /**
   * Extension mode: the extension's name, and the folder the person picked
   * for it. The host makes the extension from the SDK's template first — in
   * that folder, or a new `<extensions home>/<id>` without one — and the chat
   * starts there rather than in the project.
   */
  extension?: { id: string; folder?: string }
  /**
   * The layout template that the chat opens with (`LayoutTemplatePicker`).
   * Only sent where the surface offers the picker: New chat's door.
   */
  layoutTemplateId?: string
  /**
   * Start it and stay on New chat (⌘⏎, `chat.new.launchInBackground`): the
   * host starts the chat ⏎ would start, out of sight, and leaves the door up;
   * the panel empties for the next one. Only sent where `launchesInBackground`.
   */
  stay?: true
}

/** The warning for a folder on the other side of the Windows and WSL line, and the machine that reaches it fast. */
export type SlowFolderHint = { message: string; fasterHost: ExecutionHostId; fasterLabel: string }

/**
 * A chat on one side of the Windows and WSL line, in a folder on the other
 * side. That is supported and never blocked (decisions R73 and R88), but every
 * file that its agents touch crosses the line, which is much slower than
 * either side's own disk. The warning says where the project is and how to
 * make it fast, and offers the machine that reaches the folder directly.
 *
 *   - A WSL machine with a folder on a Windows drive: the project is on the
 *     Windows file system, and This PC reaches it directly.
 *   - This PC with a folder inside a distribution: the project is on the WSL
 *     file system, and that distribution reaches it directly.
 */
export function slowFolderHint(hostId: ExecutionHostId, folder: string | null | undefined): SlowFolderHint | null {
  if (!folder) return null
  const words = appCopy.workspace.agentComposer.newAgentPanel
  if (distroOfHostId(hostId) && /^[A-Za-z]:[\\/]/u.test(folder)) {
    return { message: words.onTheWindowsFileSystem, fasterHost: LOCAL_HOST_ID, fasterLabel: words.runOnThisPc }
  }
  const folderDistro = hostId === LOCAL_HOST_ID ? distroOfUncPath(folder) : null
  if (folderDistro) {
    return {
      message: words.onTheWslFileSystem,
      fasterHost: wslHostId(folderDistro),
      fasterLabel: words.runInWsl(folderDistro),
    }
  }
  return null
}

// The machine helpers moved to ./newChatMachines; these stay importable from
// the panel for the tests that reach them through it.
export { defaultNewChatHostId, hostRefusesFolder, resetRememberedMachineForTests } from './newChatMachines'

/** One choosable project scope: a folder some open workspace lives in. */
export type NewAgentProjectOption = {
  path: string
  label: string
  /** When a chat in it was last written to, so the picker can lead with the one used last. */
  lastUsedAt?: number
}

export type NewAgentPanelProps = {
  workspaceId: string
  /** False where the workspace cannot host a chat agent (a module's workspace type). */
  conversationWorkspaceSupported?: boolean
  forceSelection?: AgentComposerSelection | null
  /**
   * Where this launch lands when it is NOT the active workspace's own folder —
   * the New chat door, which creates a solo workspace in a project you pick. The
   * scope line becomes the picker when `projectOptions` come with it.
   */
  folderPath?: string | null
  projectOptions?: NewAgentProjectOption[]
  onSelectProject?: (path: string) => void
  /**
   * Scope the door to "No project": the chat runs in a folder of its own
   * (shared/projectless-chats.ts). Absent, nothing offers it.
   */
  onStartWithoutProject?: () => void
  /** Browse for a folder; `hostId` is the machine the dropdown stands on, so a WSL one opens in its home. */
  onBrowseProject?: (hostId?: ExecutionHostId) => void
  initialSelection: AgentComposerSelection
  /**
   * The engine this surface opens on when no parked draft names one. A tab
   * opened beside a chat stands on that chat's, without moving the remembered
   * one; the first pick here retires it.
   */
  initialEngine?: { cli: AgentCli; model: string | null; reasoning: string | null } | null
  /** The app-wide default a model row nobody has set still resolves to; the
   *  picker's footer writes per-row, so this is a fallback, never what it edits. */
  permissionPreset: CliPermissionPreset
  /**
   * Host performs the spawn and retypes this tab into the agent's terminal.
   * For a `stay` launch it may answer whether anything started: `false` hands
   * the prompt back to the emptied box.
   */
  onLaunch: (launch: NewAgentLaunch) => void | Promise<boolean>
  /**
   * Door-only: ⌘⏎ starts the chat and keeps this surface up, emptied and
   * focused, with the project and engine as they were. The tab strip's host
   * has nowhere to stay: its tab becomes the agent's.
   */
  launchesInBackground?: boolean
  /**
   * Offer the layout template picker: New chat's door, whose chat is made
   * with a layout of its own. The tab strip's "+" opens a tab in a layout
   * that is already there, so it does not.
   */
  offersLayoutTemplates?: boolean
  /** MCP servers picked before the panel opened (a connector's own "New chat"); still removable. */
  initialMcpServers?: AgentComposerConnector[] | null
  /** Cancel. Nothing was created, so there is nothing else to undo. */
  onClose: () => void
  /**
   * Draw a close control on the surface itself. The tab host does not need one
   * — its tab has an `×` — but the New chat door has no tab, and without this
   * the surface has no way out at all.
   */
  showCloseButton?: boolean
  /**
   * Door-only: start a
   * chat agent on a paired machine instead of this one. Present = the panel
   * offers the machine dropdown (This device first, paired machines after —
   * one dropdown, no separate Local/Remote switch; owner ruling 2026-09-03) and
   * routes a remote launch here instead of `onLaunch`.
   */
  onLaunchRemote?: (launch: RemoteNewChatLaunch) => Promise<void>
  /**
   * Open on a paired machine's project (a remote chat's or project's "New chat
   * in project"): that machine is picked, and the project its chat
   * `workspaceId` stands in, as a person would pick them. Applied once, as the
   * remembered machine is; absent, the door opens as it always does. A chat
   * that machine refused reopens on its folder or on no project the same way.
   */
  remoteProject?: RemoteSeed | null
  /**
   * The tab strip's "+" beside a chat that another machine holds: the agent
   * joins that chat there, in its folder. The machine and the project are then
   * facts rather than choices, and a chat agent goes to `onLaunchRemote`.
   */
  inChat?: { target: EnvironmentTarget; project: RemoteProject } | null
  /**
   * The New agent tab that this panel is in. What it sends to another machine
   * is held under it, and it opens on that again when it was refused
   * (`newAgentTabLaunch.ts`).
   */
  tabId?: string
  /**
   * Open on this machine of this computer's (a WSL distribution), for the
   * folder the door opens on: New chat over a chat that runs there. It leads
   * the machine picked last, and a pick made in the door leads it.
   */
  initialHostId?: ExecutionHostId | null
  /**
   * Opened by New chat without a worktree (`chat.newWithoutWorktree`): the
   * worktree chip starts off, whatever the project remembers, and stays as the
   * person then sets it.
   */
  startsWithoutWorktree?: boolean
  /**
   * Door-only: clone a repository for the project selector's Import-from-Git
   * source. The HOST runs the clone so a finish after the selector closed
   * still adopts the project; absent, the panel clones for itself.
   */
  onCloneProject?: (request: ProjectCloneRequest) => Promise<ProjectCloneResult>
  /**
   * Door-only: the window's parked-draft
   * key. Present, the surface seeds its prompt, images, engine row, skills and
   * MCP picks from the draft parked under it and writes every change back, so
   * stepping off the door and back (Back/Forward, a sidebar click) loses
   * nothing. The HOST clears the draft when the chat starts or the panel is
   * closed on purpose; this surface only ever writes. The tab-strip host
   * passes none and keeps its per-tab state.
   */
  draftKey?: string
  /**
   * Door-only: open switched to Scheduled agent (the clock beside New chat).
   * The switch itself is offered wherever the door is and the Scheduled
   * agents module is on.
   */
  initialMode?: NewAgentPanelMode
  /**
   * Door-only: the scheduled agent this panel edits, opened from its row in
   * the sidebar's Scheduled section. The panel opens on its prompt, schedule, machine, engine, skills,
   * MCP servers and worktree, and its primary action saves rather than
   * creates. Absent, the panel creates.
   */
  editingScheduledAgent?: ScheduledAgentView | null
  /**
   * The machine the scheduled agent being edited runs on, and whether every
   * schedule there is paused: a paired desktop (its pairing, `connectionId`)
   * or another environment this window follows (an SSH machine, by its
   * `route` alone). The panel saves, pauses and runs it there; a paired
   * desktop's opens on that machine and its project there. Absent, it is this
   * computer's.
   */
  editingScheduledAgentRemote?: {
    route: string
    connectionId: string | null
    machineName: string
    pausedAll: ScheduledAgentsPause | null
  } | null
  /** Told once a scheduled agent was created or saved, with the record main returned. */
  onScheduled?: (agent: ScheduledAgentView) => void
  /** The edited scheduled agent's recent runs, newest first: the chats its runs started. */
  scheduledRuns?: readonly ScheduledRunEntry[]
  /** Open one of those runs' chats. */
  onOpenScheduledRun?: (workspaceId: string) => void
  /**
   * Door-only, in a window with no chats: the panel the window opens on next
   * launch. It takes over the static New chat box the window booted with
   * (public/boot-composer.js), and records itself, while untouched, as the box
   * the next launch draws.
   */
  bootComposer?: boolean
}

/**
 * What the door starts: a chat now, a scheduled agent that starts one each
 * time its schedule comes round, or an extension — a new project made inside
 * the chosen one, and a chat in it. The project's own instructions send the
 * agent to Studio's `extension.guide` tool; no skill rides the chat.
 */
export type NewAgentPanelMode = 'chat' | 'scheduled' | 'extension'

/**
 * What a remote launch carries: the target, and the launch identity. It is
 * always a chat agent, which runs in that machine's conversation runtime and is
 * followed from here; terminals do not cross the tailnet.
 */
/**
 * A chat New chat starts on another environment:
 * by its route, whatever kind of machine it is, through that environment's
 * own `conversation.create`.
 */
export type RemoteNewChatLaunch = {
  /** The environment's route (`environmentRouteOf`). */
  route: string
  /**
   * The layout that the chat opens with: the layout of the template that New
   * chat picked, which that machine keeps with the chat. Absent for
   * Conversation only.
   */
  openLayout?: ChatLayoutRow
  /**
   * Make the chat a fresh container of its own at this place, and start it
   * there, with the project cloned from its remote (`chat-containers`).
   */
  container?: { place: ContainerHost }
  /**
   * Told how the container's making goes: every step taken so far, in words,
   * as each starts, and why it failed if it did. A failure is said through
   * this, in the panel, rather than as a toast.
   */
  onContainerSetup?: (setup: { steps: string[]; failed?: string }) => void
  machineName: string
  /** Start it in a folder of its own there: `remoteWorkspaceId` then names nothing. */
  noProject?: true
  /**
   * Start it in this folder there, as that machine spells it, which no
   * workspace there names yet (`new-chat-folder`): `remoteWorkspaceId` then
   * names nothing.
   */
  folder?: string
  remoteWorkspaceId: string
  remoteWorkspaceName: string
  /** The project's folder on that machine, as the gateway disclosed it. */
  remoteWorkspaceRoot: string | null
  prompt: string
  cli?: AgentCli
  cliModel?: string | null
  permissionPreset: CliPermissionPreset
  /**
   * The effort level picked, for a machine that keeps one (`new-chat-effort`).
   * Absent for one that does not: the panel offered no level there.
   */
  effort?: string
  /** At its model's faster speed, where that machine takes it (`conversation-fast-mode`). */
  fast?: true
  /**
   * The branch the chat starts on over there, as the panel read it before the
   * create: the checkout's, or the picked worktree's. A new worktree's branch
   * is the machine's to name, and its answer replaces this one.
   */
  branch: string | null
  /**
   * Where in the project the chat runs, when not its own checkout: a worktree
   * cut for it there, or one the project already has. Absent, the checkout.
   */
  worktree?: MeshNewChatWorktree
  /** Which repository the remote workspace is, as its machine served it. */
  remoteRepository: RepositoryIdentity | null
  /** That machine's skill ids, attached as the chat's chips and installed over there. */
  skills?: string[]
  /**
   * The images staged with the prompt, as their bytes: the files that hold
   * them here name nothing on that machine, so the bytes go up on this
   * window's connection to it (`uploads.*`) and the first message names them
   * there.
   */
  images?: ConversationImageAttachment[]
  /**
   * Files attached from this computer's disk, by path: read here and sent up
   * with the first message (`uploads.*`, `purpose: 'attachment'`), and kept
   * by that machine, which attaches them by its own path to them.
   */
  files?: string[]
}

// A staged image as it crosses to a paired machine: the attachment alone,
// without the path of the file that holds it here.
function remoteImage({ id, mediaType, dataBase64, name, byteLength }: NewChatDraftImage): ConversationImageAttachment {
  return { id, mediaType, dataBase64, byteLength, ...(name ? { name } : {}) }
}

// A scheduled agent keeps its skills by id and name; the composer's chips
// want the skill as the inventory lists it, and the id and name are what they
// show and what the run attaches.
function scheduledSkill(skill: { id: string; name: string }): WorkspaceSkill {
  return { id: skill.id, name: skill.name, source: 'custom', harnesses: [], installState: 'installed' }
}

const NO_SCHEDULED_RUNS: readonly ScheduledRunEntry[] = []
const NO_SETUPS: readonly ChatSetup[] = []

/**
 * Where focus goes when a choice in a chip's menu takes that chip away. The
 * cube and the machine chip share one place on the strip: leaving a container
 * brings the machine chip back, and picking a container from the machine chip
 * brings the cube. When "Don't use a knowledge base" takes the knowledge chip
 * away, nothing takes its place, so focus goes to the "+". The "+" also takes
 * focus when the machine chip is not offered.
 */
const COMPOSER_PLUS = '[data-composer-options="true"]'
const CHIP_FOCUS_SUCCESSION: readonly FocusSuccession[] = [
  {
    lost: '[data-container-trigger="true"], [data-machine-trigger="true"]',
    next: ['[data-container-trigger="true"]', '[data-machine-trigger="true"]', COMPOSER_PLUS],
  },
  { lost: '[data-knowledge-chip="true"]', next: ['[data-knowledge-chip="true"]', COMPOSER_PLUS] },
]

/** How long after the door mounts the chat's code is fetched: past its first paint, well before an Enter. */
const PRELOAD_CHAT_AFTER_MS = 200

/** How long the folder typed for another machine stands still before that machine is asked whether it is a git repository. */
const MACHINE_FOLDER_SETTLE_MS = 400

/** ⌘⏎ in the prompt: start the chat and stay on New chat (see the registry). */
const LAUNCH_IN_BACKGROUND_COMMAND = 'chat.new.launchInBackground'
const MACHINE_PICKER_COMMAND = 'chat.new.machinePicker.open'
const WORKTREE_TOGGLE_COMMAND = 'chat.new.worktree.toggle'

/**
 * A folder this computer names that is another machine's, not one it hosts
 * (an SSH machine's `ssh://<id>/…`, a paired desktop's `paired://<pairing>/…`,
 * as its Files pane names it): that machine's route, and the folder as
 * it spells it. Null for a folder here or in a WSL distribution's share.
 */
function farFolderOf(folder: string | null): { route: string; folder: string } | null {
  const route = folder ? machineRouteOfPath(folder) : null
  if (!folder || !route || isWslHostId(route)) return null
  const spelled = paneSpellingOf(route)?.toMachine(folder) ?? null
  return spelled ? { route, folder: spelled } : null
}

// `/schedule` at the end of the prompt, and whatever follows it on that line.
const SCHEDULE_COMMAND = /(?:^|\s)\/schedule(?:[ \t]+([^\n]*))?$/u

/**
 * The launch surface: New chat, and the tab strip's "+".
 *
 * One composer, and nothing above it (owner ruling 2026-10-04): no mark, no
 * greeting, no switch between a chat and a scheduled agent. The box holds the
 * prompt and one row of quiet controls — the "+" that opens how the launch
 * starts and what it starts with, a tag beside it for each choice that is not
 * the default, the model, and a small round send. Tucked under the box, one
 * piece with it, is the context strip: the machine, the project, and the
 * worktree and branch, which say where the launch runs.
 *
 * Nothing here creates anything: `onLaunch` hands the host a confirm plus the
 * prompt, and the host retypes this tab into the agent's terminal.
 */
export default function NewAgentPanel({
  workspaceId,
  conversationWorkspaceSupported = true,
  forceSelection,
  folderPath,
  projectOptions,
  onSelectProject,
  onStartWithoutProject,
  onBrowseProject,
  initialSelection,
  initialEngine,
  permissionPreset,
  onLaunch,
  launchesInBackground = false,
  offersLayoutTemplates = false,
  initialMcpServers,
  onClose,
  showCloseButton = false,
  onLaunchRemote,
  remoteProject = null,
  inChat = null,
  tabId,
  initialHostId = null,
  startsWithoutWorktree = false,
  onCloneProject,
  draftKey,
  initialMode = 'chat',
  editingScheduledAgent = null,
  editingScheduledAgentRemote = null,
  onScheduled,
  scheduledRuns = NO_SCHEDULED_RUNS,
  onOpenScheduledRun,
  bootComposer = false,
}: NewAgentPanelProps) {
  // The parked draft, read once at mount: what the door held when the person
  // last stepped off it. An explicit connector attachment leads the draft's
  // own picks (a connector "New chat" over a parked draft adds, never doubles).
  const [draft] = React.useState(() => (draftKey ? readNewChatDraft(draftKey) : tabId ? heldTabDraft(tabId) : null))
  // A scheduled agent being edited opens on everything it was made with, and
  // stays a scheduled agent: there is no switching it to a chat.
  const editing = editingScheduledAgent
  const editingRemote = editing ? editingScheduledAgentRemote : null
  // Where an edit of another machine's schedule is addressed: a paired
  // desktop by its pairing, another environment by its route.
  const editingTarget = editingRemote
    ? editingRemote.connectionId
      ? { id: editingRemote.connectionId, machineName: editingRemote.machineName }
      : { route: editingRemote.route, name: editingRemote.machineName }
    : null
  const [mode, setMode] = React.useState<NewAgentPanelMode>(editing ? 'scheduled' : initialMode)
  const extensionMode = mode === 'extension'
  // A scheduled agent's draft reopens on the schedule it was left with.
  const draftSchedule = editing ? null : (draft?.schedule ?? null)
  const [cron, setCron] = React.useState(
    () => editing?.schedule.cron ?? draftSchedule?.cron ?? DEFAULT_SCHEDULED_AGENT_CRON,
  )
  // A one-time schedule's moment, or null for the cron's repeats. Scheduling
  // from the "+" starts here, at the next whole hour: the prompt, sent later.
  const [once, setOnce] = React.useState<number | null>(() =>
    editing ? (editing.schedule.once ?? null) : (draftSchedule?.once ?? null),
  )
  // Written in this computer's zone: the scheduler runs here, on its clock.
  const [scheduleTimezone] = React.useState(() => editing?.schedule.timezone ?? localTimeZone())
  const scheduledAgentsEnabled = useWorkspaceStore((s) =>
    selectModuleEnabled(s.appSettings.modules, 'scheduled-agents'),
  )
  // Every machine this desktop knows, one list whatever kind each is.
  // Those on THIS computer (this one, and the WSL
  // distributions turned on in Settings ▸ Machines) are offered only where a
  // launch creates its workspace — the door — because a workspace's machine
  // is fixed once it exists. One entry on macOS and Linux, which draws exactly
  // what it drew.
  const hostChoosable = Boolean(onBrowseProject || onSelectProject)
  const listedMachines = useListedMachines()
  // Until this window has read its machines, the ones that it listed last
  // time, so that a panel opened on another machine shows it at once.
  const environments = listedMachines.length > 0 ? listedMachines : savedMachines()
  React.useEffect(() => {
    if (listedMachines.length > 0) rememberMachines(listedMachines)
  }, [listedMachines])
  const hereEnvironments = React.useMemo(
    () => (hostChoosable ? environments.filter(environmentOnThisComputer) : []),
    [environments, hostChoosable],
  )
  // A machine on this computer is named by its route, which is its host id.
  const rememberedHost =
    rememberedEnvironment.route && isWslHostId(rememberedEnvironment.route) ? rememberedEnvironment.route : null
  const [pickedHostId, setPickedHostId] = React.useState<ExecutionHostId | null>(() =>
    editing ? editing.hostId : rememberedHost,
  )
  const scopeFolder = folderPath !== undefined ? folderPath : null
  // The machine chosen in this door, and the folder it was chosen for. It
  // wins over the folder's own default (a folder inside Ubuntu on This PC, a
  // `C:\` folder on WSL) until the folder changes; a scheduled agent being
  // edited opens on the machine it was saved with.
  const [chosenHost, setChosenHost] = React.useState<{ hostId: ExecutionHostId; folder: string | null } | null>(() => {
    const opensOn = editing?.hostId ?? initialHostId
    return opensOn ? { hostId: opensOn, folder: folderPath ?? null } : null
  })
  // A remembered pick counts only while that machine is still offered and
  // answering: one turned off in Settings, or gone from WSL, falls back to
  // this machine rather than launching somewhere the dropdown no longer shows.
  const stillOffered = (id: ExecutionHostId | null): boolean =>
    id === LOCAL_HOST_ID ||
    (id !== null &&
      hereEnvironments.some((entry) => environmentRouteOf(entry) === id && environmentStatus(entry).kind !== 'offline'))
  const chosenForFolder =
    chosenHost && chosenHost.folder === scopeFolder && stillOffered(chosenHost.hostId) ? chosenHost.hostId : null
  // Where the folder was last opened, kept over a restart. A schedule being
  // edited has its own machine, and none saved with it means this one.
  const lastOpenedOn = useWorkspaceStore((s) =>
    scopeFolder && !editing ? (s.appSettings.projectHosts?.[projectFolderKey(scopeFolder)] ?? null) : null,
  )
  const hostId: ExecutionHostId = hostChoosable
    ? defaultNewChatHostId(
        scopeFolder,
        stillOffered(pickedHostId) ? pickedHostId : null,
        chosenForFolder,
        stillOffered(lastOpenedOn) ? lastOpenedOn : null,
      )
    : LOCAL_HOST_ID
  const pickLocalHost = (next: ExecutionHostId): void => {
    rememberedEnvironment.route = next === LOCAL_HOST_ID ? null : next
    setPickedHostId(next === LOCAL_HOST_ID ? null : next)
    setChosenHost({ hostId: next, folder: scopeFolder })
  }
  // Which agent CLIs the chosen machine has, when it is not this one: a WSL
  // distribution's own probe, or another environment's Studio's, asked when
  // the machine is picked — never on focus. This machine's answer stays the
  // store's, exactly as before. Keyed by the machine it was asked of.
  const hostSettings = useWorkspaceStore((s) => s.appSettings.hosts)
  const catalogIds = useWorkspaceStore((s) => s.pluginCatalogEntries.map((entry) => entry.id).join('\u0000'))
  const [hostAvailability, setHostAvailability] = React.useState<{
    machine: string
    map: AgentCliAvailabilityMap
    status: 'loading' | 'ready' | 'error'
  } | null>(null)
  const activeWorkspaceRoot = useWorkspaceStore(
    (s) => s.workspaces.find((w) => w.id === workspaceId)?.folderPath ?? null,
  )
  // An explicit scope wins: skills, the worktree probe and the scope line all
  // have to describe the folder the agent will actually run in.
  const workspaceRoot = folderPath !== undefined ? folderPath : activeWorkspaceRoot
  // The other machine that New chat opens on, worked out in its first render
  // from what the machines answered last time, so that the first frame
  // already shows the machine, its projects, the project and its branch: the
  // machine that a schedule being edited runs on, the one that a project or
  // a folder in hand is on, else the machine picked last in this session.
  // That machine is asked again once the panel is up (`refreshRemoteTarget`).
  // A machine that is not listed yet, or a door that cannot start a chat on
  // another machine, opens on this one and is settled further down, as before.
  const [opening] = React.useState(() => {
    // Beside another machine's chat there is nothing to work out: it runs there.
    if (inChat)
      return {
        target: inChat.target,
        keep: null,
        typedFolder: '',
        state: {
          target: inChat.target,
          workspaces: null,
          projects: null,
          error: null,
          picked: inChat.project,
          checkout: savedCheckout(inChat.target.route, inChat.project.workspaceId),
          reached: true,
          takesFolder: false,
        } satisfies RemoteTargetState,
      }
    const openingSelection =
      editing || initialMode === 'scheduled' ? null : (forceSelection ?? draft?.selection ?? initialSelection)
    if (
      !onLaunchRemote ||
      !conversationWorkspaceSupported ||
      initialMode === 'extension' ||
      (editing && !editingRemote) ||
      openingSelection?.kind === 'terminal'
    )
      return null
    const editedOn = editingRemote && editing ? { route: editingRemote.route, folderPath: editing.folderPath } : null
    const folderSeed = farFolderOf(scopeFolder)
    const askedRoute = editedOn?.route ?? remoteProject?.route ?? folderSeed?.route ?? null
    const route = askedRoute ?? (initialHostId ? null : rememberedEnvironment.route)
    const entry = route
      ? environments.find(
          (candidate) => !environmentOnThisComputer(candidate) && environmentRouteOf(candidate) === route,
        )
      : undefined
    if (!entry) return null
    const target: EnvironmentTarget = { route: environmentRouteOf(entry), name: entry.displayName }
    const asked: RemoteAsked = {
      keep: editedOn ? null : (savedFolderIdentity(workspaceRoot) ?? null),
      seed: remoteProject,
      folderSeed,
      editedOn,
    }
    const unanswered: RemoteTargetState = {
      target,
      workspaces: null,
      projects: null,
      error: null,
      picked: null,
      checkout: null,
      reached: false,
      takesFolder: false,
    }
    const answered = savedBrowses().get(target.route)?.browse
    return {
      target,
      keep: asked.keep,
      // A refused chat's own folder comes back before the folder that the door was scoped to.
      typedFolder:
        remoteProject?.route === target.route && remoteProject.folder !== undefined
          ? remoteProject.folder
          : folderSeed?.route === target.route
            ? folderSeed.folder
            : (lastTypedFolders.get(target.route) ?? ''),
      state: answered ? remoteTargetAnswered(unanswered, answered, asked, false) : unanswered,
    }
  })
  const [pickedRemoteTarget, setRemoteTarget] = React.useState<RemoteTargetState | null>(() => opening?.state ?? null)
  // The chat's own project, as its machine lists it now: a tab that was open
  // before that machine answered learns its folder when it does.
  const inChatProject = inChat?.project ?? null
  const remoteTarget = React.useMemo(
    () => (pickedRemoteTarget && inChatProject ? { ...pickedRemoteTarget, picked: inChatProject } : pickedRemoteTarget),
    [pickedRemoteTarget, inChatProject],
  )
  // Whether the project on another machine is one that the person picked,
  // which no answer from that machine moves. A project that the panel picked
  // from an answer follows the next answer.
  const personPicked = React.useRef(false)
  // A fresh container made for the chat as it starts, at the place picked
  // (docs/design/container-chats.md). Settings ▸ Machines can make one the
  // first pick, until the person picks anything else here.
  const newChatContainer = useWorkspaceStore((s) => s.appSettings.newChatContainer ?? null)
  // The layout template that the picker stands on, which the launch sends.
  // New chat remembers its pick for the chats after it. The editor of a
  // schedule shows and sets that schedule's own, and leaves the remembered
  // one alone.
  const lastLayoutTemplateId = useWorkspaceStore((s) => s.appSettings.lastLayoutTemplateId)
  const setLastLayoutTemplate = useWorkspaceStore((s) => s.setLastLayoutTemplate)
  const savedLayoutTemplates = useWorkspaceStore((s) => s.appSettings.layoutTemplates)
  const editedLayoutTemplateId = editing?.layoutTemplate?.id ?? CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID
  const [scheduleLayoutTemplateId, setScheduleLayoutTemplateId] = React.useState(editedLayoutTemplateId)
  const layoutTemplateChoice = React.useMemo<LayoutTemplateChoice>(
    () =>
      editing
        ? { pickedId: scheduleLayoutTemplateId, pick: setScheduleLayoutTemplateId }
        : { pickedId: lastLayoutTemplateId, pick: setLastLayoutTemplate },
    [editing, scheduleLayoutTemplateId, lastLayoutTemplateId, setLastLayoutTemplate],
  )
  const pickedLayoutTemplateId = layoutTemplateChoice.pickedId
  const [freshPlace, setFreshPlace] = React.useState<ContainerHost | null>(null)
  const freshPicked = React.useRef(false)
  // While the machine is asked which CLIs it has, it offers the ones that it
  // had last time, so the picker does not change under the person.
  const cliMachine = remoteTarget?.target.route ?? (isWslHostId(hostId) && windowHasStudio() ? hostId : null)
  const keptClis =
    cliMachine && (hostAvailability?.machine !== cliMachine || hostAvailability.status === 'loading')
      ? savedClis(cliMachine)
      : null
  const shownAvailability = keptClis
    ? { map: keptClis, status: 'ready' as const }
    : hostAvailability
      ? { map: hostAvailability.map, status: hostAvailability.status }
      : null
  // Where the chat would start, for an agent that names its own models: the
  // machine picked (another environment's Studio, or a WSL one on this
  // computer, by its route) and the folder there. New chat asks that machine,
  // in that folder, and asks again when either changes.
  const modelMachineRoute = remoteTarget?.target.route ?? (hostId !== LOCAL_HOST_ID ? hostId : null)
  const modelMachineName =
    remoteTarget?.target.name ??
    hereEnvironments.find((entry) => environmentRouteOf(entry) === modelMachineRoute)?.displayName ??
    modelMachineRoute ??
    ''
  const modelFolder = remoteTarget ? (remoteTarget.picked?.folderPath ?? null) : (workspaceRoot ?? null)
  const modelScope = React.useMemo(
    () =>
      modelMachineRoute
        ? {
            key: modelMachineRoute,
            source: () => environmentProviderSource({ route: modelMachineRoute, name: modelMachineName }),
            ...(modelFolder ? { cwd: modelFolder } : {}),
          }
        : localAgentModelScope(modelFolder),
    [modelMachineRoute, modelMachineName, modelFolder],
  )
  // The New chat door, which opens on the Worktree switch's last position in
  // the project: not a scheduled agent being edited, nor one or an extension
  // being made, which open with it off.
  const worktreeDoor = Boolean(draftKey) && !editing && initialMode !== 'scheduled' && initialMode !== 'extension'
  // The machine the chat will run on, as the project's memory and its
  // knowledge base are asked of it: this computer's own Studio, else the one
  // picked (a paired desktop, an SSH machine, a WSL distribution).
  const openExtensionsPage = useWorkspaceStore((state) => state.openExtensionsPage)
  const addMcpServer = React.useCallback(() => openExtensionsPage({ filter: 'mcp' }), [openExtensionsPage])
  const chatMachineTarget = React.useMemo(
    () => ({
      route: modelMachineRoute ?? WINDOW_STUDIO_ROUTE,
      name: modelMachineRoute ? modelMachineName : appCopy.workspace.agentComposer.knowledgeBaseMenu.thisComputer,
    }),
    [modelMachineRoute, modelMachineName],
  )
  // A folder typed for another machine, once that machine says it is a
  // repository there (set further down, where the typing is read): the
  // project the memory is about when no project of its own was picked.
  const [settledTypedFolder, setSettledTypedFolder] = React.useState<string | null>(null)
  const memoryFolder = modelFolder || settledTypedFolder
  // Where the switch was last left in this project, on the machine the chat
  // will run on (owner ruling 2026-12-03): on unless it was turned off there.
  const worktreeMemoryPlace = React.useMemo(
    () => (worktreeDoor && memoryFolder && !extensionMode ? { target: chatMachineTarget, folder: memoryFolder } : null),
    [worktreeDoor, memoryFolder, extensionMode, chatMachineTarget],
  )
  const worktreePlaceKey = newChatWorktreePlaceKey(worktreeMemoryPlace)
  const worktreeMemory = useNewChatWorktreeMemory(worktreeMemoryPlace)
  // A parked draft that the person left something in keeps the switch as it
  // was left, wherever the door goes, as it always did. A draft of nothing
  // but defaults (the door was only stepped off) is not the person's choice,
  // and must not pin the switch against what the project remembers.
  const draftKeepsWorktree =
    draft?.worktreeName !== undefined && (newChatDraftHasContent(draft) || Boolean(draft.worktreeName))
  // Where the switch is the person's own rather than the memory's: each place
  // where they turned it or typed a name, with how they left it there, or
  // everywhere for a draft that keeps its own position.
  const ownWorktree = React.useRef<{ everywhere: boolean; places: Map<string, string | null> }>({
    everywhere: draftKeepsWorktree || startsWithoutWorktree,
    places: new Map(),
  })
  // The place the switch was last set for, so coming back to a place sets it
  // once and a later change of memory there does not.
  const worktreeSetFor = React.useRef<string | null>(null)
  const composer = useAgentComposer({
    modelScope,
    ...(shownAvailability ? { availability: shownAvailability } : {}),
    showTerminal: true,
    conversationAvailable: true,
    // A scheduled agent's runs are chats: a terminal needs someone at it. An
    // extension is built in a chat too.
    // Another machine runs chat agents only, so opening on one opens on a chat.
    initialSelection:
      editing || initialMode === 'scheduled' || initialMode === 'extension' || opening
        ? { kind: 'conversation' }
        : (forceSelection ?? draft?.selection ?? initialSelection),
    initialMcpServers: editing
      ? editing.mcpServers
      : draft
        ? mergeDraftConnectors(initialMcpServers, draft.mcpServers)
        : initialMcpServers,
    initialSkills: editing ? editing.skills.map(scheduledSkill) : initialMode === 'extension' ? [] : draft?.skills,
    // A New chat opens the chip where it was last left in its project: in a
    // worktree of its own unless the person turned it off there (owner ruling
    // 2026-12-03, which replaced "always on" of 2026-10-04). The door only
    // (the one with a parked draft); a scheduled agent or an extension opens
    // with it off, and the pane's "+" spawns beside a workspace that already
    // has its folder. A parked draft opens the chip as the person left it,
    // name and all. Another machine's memory is not known yet here: the chip
    // opens on and moves when that machine answers.
    initialWorktreeName: editing
      ? (editing.worktree?.name ?? null)
      : worktreeDoor && !startsWithoutWorktree
        ? draftKeepsWorktree
          ? (draft?.worktreeName ?? '')
          : newChatWorktreeName(worktreeMemory.remembered ?? true)
        : null,
    // The engine a parked draft was made on, when whoever made it stored none —
    // a card's `Go` picker, which must not move this door's remembered engine
    // on its way past. The panel opens standing on that row and
    // launches it; the first row picked here retires it.
    initialEngine: editing
      ? { cli: editing.cli, model: editing.cliModel, reasoning: null }
      : (draft?.engine ?? initialEngine ?? null),
  })
  const { selection } = composer
  // The switch follows the project's memory: when the door moves to another
  // project or machine, when another machine answers, and when this one's
  // memory changes. Never where the switch is the person's own.
  const setComposerWorktreeName = composer.setWorktreeName
  const rememberedWorktree = worktreeMemory.remembered
  React.useEffect(() => {
    if (worktreePlaceKey === null || ownWorktree.current.everywhere) return
    const arrived = worktreeSetFor.current !== worktreePlaceKey
    const own = ownWorktree.current.places
    if (own.has(worktreePlaceKey)) {
      // Back where the person left it: as they left it, once.
      if (arrived) setComposerWorktreeName(own.get(worktreePlaceKey) ?? null)
      worktreeSetFor.current = worktreePlaceKey
      return
    }
    if (rememberedWorktree === null) return
    worktreeSetFor.current = worktreePlaceKey
    // On keeps a name already typed; off drops it, as turning the chip off does.
    setComposerWorktreeName((current) => (rememberedWorktree ? (current ?? '') : null))
  }, [worktreePlaceKey, rememberedWorktree, setComposerWorktreeName])
  // Turning the switch in the door is remembered for the project's next new
  // chats. Typing a name is not a turn and is not remembered, but it makes
  // the switch the person's own here, so a late answer does not drop it.
  const rememberWorktree = worktreeMemory.remember
  const composerWorktreeName = composer.worktreeName
  const changeWorktree = React.useCallback(
    (next: string | null) => {
      setComposerWorktreeName(next)
      if (!worktreeDoor) return
      const turned = (next !== null) !== (composerWorktreeName !== null)
      const own = ownWorktree.current.places
      if (worktreePlaceKey !== null && (turned || next || own.has(worktreePlaceKey))) {
        own.set(worktreePlaceKey, next)
        worktreeSetFor.current = worktreePlaceKey
      }
      if (turned) rememberWorktree(next !== null)
    },
    [setComposerWorktreeName, worktreeDoor, composerWorktreeName, worktreePlaceKey, rememberWorktree],
  )
  const setLastNewChatAgent = useWorkspaceStore((s) => s.setLastNewChatAgent)
  const isChatLaunch = selection.kind === 'conversation'

  const driveHint = slowFolderHint(hostId, workspaceRoot)
  // Closing the warning hides it for this machine and folder until either changes.
  const [closedDriveHint, setClosedDriveHint] = React.useState<string | null>(null)
  const driveHintKey = `${hostId}\u0000${workspaceRoot ?? ''}`
  const driveAdvisory = driveHint && closedDriveHint !== driveHintKey ? driveHint : null
  // Picks were installed and synced into ONE project; a change of project
  // after picking would launch the agent somewhere they are not.
  // Nor would picks from this computer's lists mean anything in a WSL
  // distribution, whose lists are its own: a change of machine clears them too.
  const pickedPlace = `${isWslHostId(hostId) ? hostId : LOCAL_HOST_ID}\u0000${workspaceRoot ?? ''}`
  const pickedForRoot = React.useRef(pickedPlace)
  const { setSkills, setMcpServers } = composer
  const dropPicks = React.useCallback(() => {
    setSkills([])
    setMcpServers([])
  }, [setSkills, setMcpServers])
  React.useEffect(() => {
    if (pickedForRoot.current === pickedPlace) return
    pickedForRoot.current = pickedPlace
    dropPicks()
  }, [dropPicks, pickedPlace])
  // The PROJECT, not the workspace: a solo-chat workspace is called things like
  // "new chat panel", which says nothing about where the agent will run. The
  // folder it opens in is the fact worth showing, so a wrong-project spawn is
  // visible before it happens.
  const projectless = isProjectlessChatsRoot(workspaceRoot)
  const projectLabel = React.useMemo(() => {
    const folder = workspaceRoot?.trim()
    if (!folder) return null
    // A worktree's folder (a pool slot, one New chat cut) is how the chat is
    // isolated, not a place the person chose: it is labelled as its project.
    const project = workspaceProjectRootOf({ folderPath: folder }) ?? folder
    if (isProjectlessChatsRoot(project)) return PROJECTLESS_CHATS_LABEL
    return projectOptions?.find((option) => option.path === project)?.label ?? basename(project) ?? project
  }, [projectOptions, workspaceRoot])
  // Can this surface change where the agent runs? True when the host gave us
  // any way to — a folder browser, or projects to switch between. Deliberately
  // NOT a function of whether a project is currently chosen: see the scope line
  // below for why that inversion is the bug this replaces.
  const canChooseProject =
    Boolean(onBrowseProject) || Boolean(onSelectProject && projectOptions && projectOptions.length > 0)
  // The machine dimension. One dropdown: This device is the default entry,
  // every other environment follows, whatever its route. Another machine as
  // the target swaps the project choice for that machine's own projects
  // (asked of its Studio), or a folder typed for it, and routes the launch to
  // its `conversation.create`. What runs there is always a chat agent, in that
  // machine's own conversation runtime, followed from here: terminals do not
  // cross to it, so a terminal agent or a bare terminal is this computer's
  // only. Picking a machine turns the launch into a chat; picking Agent or
  // Terminal after that returns it to This device rather than lying about
  // where it would run.
  // The folder typed for the machine aimed at, when no project of its own is picked.
  const [typedFolder, setTypedFolder] = React.useState(() => opening?.typedFolder ?? '')
  // What each paired machine holds, read once per machine per door open:
  // the machine dropdown says which machines
  // have the project in hand, and a pick that keeps the project reads its
  // workspace off this rather than asking the machine again.
  const [machineBrowses, setMachineBrowses] = React.useState<Map<string, MachineBrowseEntry>>(
    () => new Map(savedBrowses()),
  )
  const nameMachine = useMachineNamer()
  const browseMachine = React.useCallback((target: EnvironmentTarget): Promise<EnvironmentBrowse> => {
    setMachineBrowses((current) => {
      const existing = current.get(target.route)
      return existing && existing !== 'loading' ? current : new Map(current).set(target.route, 'loading')
    })
    // Asked of that machine's Studio by this window itself.
    return browseEnvironment(target)
      .then((browse) => {
        const at = Date.now()
        rememberBrowse(browse, at)
        setMachineBrowses((current) => new Map(current).set(target.route, { browse, at }))
        return browse
      })
      .catch((error: unknown) => {
        const failed: EnvironmentBrowse = {
          route: target.route,
          reachable: false,
          unreachableReason: error instanceof Error ? error.message : String(error),
          unauthorized: false,
          workspaces: [],
          gaps: [],
          takesFolder: false,
          grantScopes: [],
        }
        setMachineBrowses((current) => new Map(current).set(target.route, { browse: failed, at: Date.now() }))
        return failed
      })
  }, [])
  // The identity in hand, readable at the moment a browse RESOLVES rather
  // than when the pick was made: the remembered machine is picked as soon as
  // the machine list arrives, usually before the local folder's identity has
  // been read, and a `keep` captured then would be null.
  const activeIdentityRef = React.useRef<RepositoryIdentity | null>(null)
  // One launch at a time: the remote create waits on a real CLI starting on
  // another machine, and a second Enter during that window must read as
  // "starting", never as a second agent.
  const [launchingHere, setRemoteLaunching] = React.useState(false)
  // A tab that was left and opened again is still waiting on what it sent.
  const tabStarting = React.useSyncExternalStore(subscribeTabLaunches, () => Boolean(tabId && tabLaunchStarting(tabId)))
  const remoteLaunching = launchingHere || tabStarting
  // A fresh container being set up for the chat, step by step, and why it failed if it did:
  // shown in the space above the box from the Enter that starts it.
  const [containerSetup, setContainerSetup] = React.useState<{ steps: string[]; failed: string | null } | null>(null)
  const remoteCapable = Boolean(onLaunchRemote)
  const joinsChat = Boolean(inChat)
  // The remembered machine is applied once: in the first render when the
  // panel opened on it, else when the list first arrives. A door opened on a
  // machine of this computer's has its machine already.
  const rememberedApplied = React.useRef(opening !== null || initialHostId !== null)
  const seededProjectRef = React.useRef(remoteProject)
  // A folder in hand that is another machine's (an SSH machine's project's
  // "New chat in project", `ssh://<id>/…`): New chat opens on that machine,
  // in that folder as it spells it.
  const seededFolderRef = React.useRef(farFolderOf(scopeFolder))
  // Another machine's schedule opens on that machine and its own project.
  const editedOnRef = React.useRef(
    editingRemote && editing ? { route: editingRemote.route, folderPath: editing.folderPath } : null,
  )
  // Chat agent is offered only where the workspace can host one; without it
  // there is nothing a paired machine could run for this launch.
  const chatAvailable =
    conversationWorkspaceSupported && composer.visibleRows.some((row) => row.kind === 'conversation')
  const remoteSelectable = remoteCapable && chatAvailable && selection.kind !== 'terminal'
  // Scheduling is the door's, and needs a chat to start: a run happens with
  // nobody at it, which a terminal cannot do.
  const scheduleOffered = hostChoosable && scheduledAgentsEnabled && chatAvailable && !extensionMode
  const scheduled = mode === 'scheduled' && (scheduleOffered || editing !== null)
  // Both run as a chat: a scheduled agent's runs have nobody at them, and an
  // extension is built with its skill in a conversation.
  const chatOnly = scheduled || extensionMode
  React.useEffect(() => {
    if (chatOnly && composer.selection.kind !== 'conversation') composer.setSelection({ kind: 'conversation' })
  }, [composer, chatOnly])
  // An extension is made on this computer: the scaffold writes to its disk. A
  // new scheduled agent may be made on another machine, run there by its
  // scheduler; one being edited stays on the machine it was saved on.
  const remoteSchedulable = scheduled && (editing === null || editingRemote !== null)
  // Beside another machine's chat, a shell opens on that machine too.
  const remoteChosenAway =
    !inChat && (!remoteSelectable || selection.kind !== 'conversation' || (chatOnly && !remoteSchedulable))
  React.useEffect(() => {
    if (remoteChosenAway) setRemoteTarget(null)
  }, [remoteChosenAway])
  React.useEffect(() => {
    // Applied once the list is read and a chat can be hosted at all: a pick
    // made before the agent list arrives would be refused and lost.
    const farRefused = !remoteSelectable || (chatOnly && !remoteSchedulable)
    if (!remoteCapable || !chatAvailable || farRefused || rememberedApplied.current || environments.length === 0) return
    const far = (route: string | null | undefined): EnvironmentEntry | null =>
      route
        ? (environments.find((entry) => !environmentOnThisComputer(entry) && environmentRouteOf(entry) === route) ??
          null)
        : null
    const targetOf = (entry: EnvironmentEntry): EnvironmentTarget => ({
      route: environmentRouteOf(entry),
      name: entry.displayName,
    })
    // The machine a schedule being edited runs on is the only one it may open
    // on; a project or folder asked for leads the remembered machine.
    // A machine asked for that the list does not hold yet is waited for.
    const editedOn = far(editedOnRef.current?.route)
    if (editedOnRef.current) {
      if (!editedOn) return
      rememberedApplied.current = true
      pickRemoteMachineRef.current(targetOf(editedOn), null, false)
      return
    }
    const asked = seededProjectRef.current?.route ?? seededFolderRef.current?.route ?? null
    const seeded = far(asked)
    if (asked && !seeded) return
    rememberedApplied.current = true
    const remembered = far(rememberedEnvironment.route)
    if (seeded) pickRemoteMachineRef.current(targetOf(seeded), undefined, false)
    else if (remembered) pickRemoteMachineRef.current(targetOf(remembered), undefined, false)
  }, [remoteCapable, chatAvailable, remoteSelectable, chatOnly, remoteSchedulable, environments])
  // "+" ▸ Container (docs/design/container-chats.md): another way to pick the
  // machine, offered wherever this computer makes containers.
  // Not offered where the managed policy turns containers off; main refuses them there too.
  const containerOffered =
    Boolean(window.api?.containersEnabled) && windowPolicyAllows('containers') && hostChoosable && !editing && !chatOnly
  // The project in hand, as an identity the next machine can be searched for:
  // the local folder's repository, or the remote project's as its machine
  // served it. Null when nothing is chosen or the folder has no remote.
  const localIdentities = useFolderRepositoryIdentities(
    React.useMemo(
      () => [workspaceRoot, ...(projectOptions ?? []).map((option) => option.path)],
      [projectOptions, workspaceRoot],
    ),
  )
  const localIdentity = workspaceRoot ? (localIdentities.get(folderIdentityKey(workspaceRoot)) ?? null) : null
  const activeIdentity: RepositoryIdentity | null = remoteTarget
    ? (remoteTarget.picked?.repository ?? null)
    : localIdentity
  activeIdentityRef.current = activeIdentity
  // The colour the scope line wears (owner ruling 2026-09-09, backlog item
  // `one-colour-per-project-on-the-folder-glyph`, decision 7). The owner's
  // words were "I keep opening up a new chat and forgetting to pick the
  // project", so the point of the hue here is not decoration: it is that a
  // chosen project and no project stop looking alike.
  //
  // The key is the project's, not the folder's or the machine's — decision 3, a
  // project is a repository. So the local scope resolves through the folder's
  // repository identity and a picked remote project through the one its machine
  // served, and the same repository on two machines therefore lands on ONE key
  // and one hue. The machine is a glyph on this line, never a second colour.
  //
  // A remote project with NO identity has no key at all, and deliberately does
  // not fall back to its path the way a local folder does. That path is a path
  // on ANOTHER machine's disk and says nothing about which repository it holds,
  // so a colour derived from it could disagree with this disk's clone of the
  // same repository — one project in two colours, the exact failure decision 3
  // exists to prevent. An older peer that does not report identities and a
  // folder that is not a repository both arrive here with `repository: null`,
  // and both get the plain glyph instead.
  const remotePicked = remoteTarget?.picked ?? null
  // A paired machine keeps a New chat's effort once its Studio has answered.
  const effortOffered = !remoteTarget || remoteTarget.reached
  const scopeProjectKey = remoteTarget
    ? remotePicked?.repository
      ? projectColorKey({ folderPath: null, repository: remotePicked.repository })
      : null
    : projectColorKey({ folderPath: workspaceRoot, repository: localIdentity })
  // The hue waits for the folder's identity to be READ. A folder with a remote
  // keys as `repo:…` and one without as `folder:…`, and the hue is hashed from
  // the key, so painting while the read is in flight would show the folder's
  // hue and then the repository's. The identities hook says "not asked yet" by
  // absence and "asked, and no remote" by a stored null, so absence is
  // precisely the thing to wait on. Until then the glyph is plain, which is
  // what an unknown project should look like anyway.
  //
  // A remote target needs no such wait: its key is a repository key or nothing,
  // and both are settled the moment the machine answered.
  const localIdentityRead = !workspaceRoot?.trim() || localIdentities.has(folderIdentityKey(workspaceRoot))
  // Kept for the next New chat, which works out in its first render whether
  // another machine has a copy of this project.
  React.useEffect(() => {
    if (workspaceRoot?.trim() && localIdentityRead) rememberFolderIdentity(workspaceRoot, localIdentity)
  }, [workspaceRoot, localIdentityRead, localIdentity])
  const scopeProjectColor = useProjectColor(remoteTarget || localIdentityRead ? scopeProjectKey : null)
  // What New chat asks of a machine's answer, with the repository to keep.
  const remoteAsked = (keep: RepositoryIdentity | null): RemoteAsked => ({
    keep: keep ?? activeIdentityRef.current,
    seed: seededProjectRef.current,
    folderSeed: seededFolderRef.current,
    editedOn: editedOnRef.current,
  })
  // Ask the machine aimed at for its projects again, and take its answer
  // where it differs from what is shown. A project that the person picked
  // meanwhile is never overwritten by a late answer.
  const refreshRemoteTarget = (target: EnvironmentTarget, keep: RepositoryIdentity | null): void => {
    void browseMachine(target).then((browse) => {
      setRemoteTarget((current) => {
        if (current?.target.route !== target.route) return current
        return remoteTargetAnswered(current, browse, remoteAsked(keep), personPicked.current)
      })
    })
  }
  const pickRemoteMachine = (
    target: EnvironmentTarget | null,
    keep: RepositoryIdentity | null = activeIdentity,
    // Only a machine the person picks here is remembered; one the door opens on by itself is not.
    remember = true,
    // A project or a typed folder chosen on the machine's page of the machine
    // chip: the machine and where on it, in one pick.
    choice: { picked: RemoteProject; folder?: string } | null = null,
  ): void => {
    if (remember) {
      rememberedEnvironment.route = target?.route ?? null
      // Another machine's skills and MCP servers are its own, so picks made for the last one go.
      if (target?.route !== remoteTarget?.target.route) dropPicks()
    }
    if (!target) {
      // Back to This device with a project in hand: keep it when a local clone
      // of the same repository is open here (changing the machine keeps the
      // project when it exists there); otherwise the line returns
      // to the folder it was scoped to before, as it always did. The folder
      // the door is already scoped to wins when it is that repository.
      const scopedIsTwin = Boolean(
        keep && workspaceRoot && sameRepository(localIdentities.get(folderIdentityKey(workspaceRoot)), keep),
      )
      const twin =
        keep && !scopedIsTwin
          ? (projectOptions ?? []).find((option) =>
              sameRepository(localIdentities.get(folderIdentityKey(option.path)), keep),
            )
          : null
      if (twin && onSelectProject && twin.path !== workspaceRoot) onSelectProject(twin.path)
      // A project that is another machine's (an SSH machine's `ssh://…`, the
      // door opened from one of its chats) is not one of this computer's:
      // with no clone of it here, This device starts a chat of no project, as
      // a machine without the project does, never one in that machine's folder.
      else if (!twin && farFolderOf(scopeFolder)) onStartWithoutProject?.()
      setRemoteTarget(null)
      return
    }
    // Another machine runs chat agents only, so choosing one is choosing a
    // chat — and where no chat can be hosted, there is nothing to choose.
    if (!chatAvailable) return
    if (composer.selection.kind !== 'conversation') composer.setSelection({ kind: 'conversation' })
    setTypedFolder(
      choice?.folder ??
        (seededProjectRef.current?.route === target.route && seededProjectRef.current.folder !== undefined
          ? seededProjectRef.current.folder
          : seededFolderRef.current?.route === target.route
            ? seededFolderRef.current.folder
            : (lastTypedFolders.get(target.route) ?? '')),
    )
    // A machine that answered before starts from that answer, and the browse
    // below refreshes it. A pick made on the machine's page was made from its
    // answer just read.
    const answered = browseOf(machineBrowses.get(target.route))
    const unanswered: RemoteTargetState = {
      target,
      workspaces: null,
      projects: null,
      error: null,
      picked: choice?.picked ?? null,
      checkout: null,
      reached: false,
      takesFolder: false,
    }
    const start =
      answered && answered !== 'loading' && remoteListingOf(answered, target.name).error === null
        ? remoteTargetAnswered(unanswered, answered, remoteAsked(keep), choice !== null)
        : unanswered
    personPicked.current = choice !== null
    setRemoteTarget(start)
    refreshRemoteTarget(target, keep)
  }
  const pickRemoteMachineRef = React.useRef(pickRemoteMachine)
  pickRemoteMachineRef.current = pickRemoteMachine
  // The machine that the panel opened on, drawn from its last answer, is
  // asked again for its projects once the panel is up.
  const refreshRemoteTargetRef = React.useRef(refreshRemoteTarget)
  refreshRemoteTargetRef.current = refreshRemoteTarget
  React.useEffect(() => {
    if (opening && !joinsChat) refreshRemoteTargetRef.current(opening.target, opening.keep)
  }, [opening, joinsChat])
  // Where on another machine the chat runs, picked on that machine's page of
  // the machine chip or in the project chip while it is the machine aimed at:
  // one of its projects, no project, or a folder typed for it. The machine
  // already aimed at keeps its answer and changes only where on it, unless it
  // had not answered: a machine that was asleep when it was aimed at, and has
  // since listed its folders on its page, is asked again so that the project
  // chip drops the old "Unavailable".
  const chooseMachineFolder = (target: EnvironmentTarget, picked: RemoteProject, folder?: string): void => {
    if (remoteTarget?.target.route !== target.route || remoteTarget.error !== null || !remoteTarget.reached) {
      pickRemoteMachine(target, activeIdentity, true, { picked, folder })
      return
    }
    if (folder !== undefined) setTypedFolder(folder)
    personPicked.current = true
    // The branch read for that project last time shows until it is read again.
    setRemoteTarget((current) =>
      current ? { ...current, picked, checkout: savedCheckout(current.target.route, picked.workspaceId) } : current,
    )
  }
  const chooseMachineFolderRef = React.useRef(chooseMachineFolder)
  chooseMachineFolderRef.current = chooseMachineFolder
  // Each machine's Import from Git and New project, kept for the panel's life
  // so that a menu's pages keep what they asked of it. A clone or a project
  // made there aims the chat at its folder, read at the time it finishes,
  // which may be long after the menu that started it closed.
  const machineSourcesRef = React.useRef(new Map<string, MachineProjectSources>())
  const machineSourcesOf = (target: EnvironmentTarget): MachineProjectSources => {
    let held = machineSourcesRef.current.get(target.route)
    if (!held) {
      held = machineProjectSources(target, (path) => chooseMachineFolderRef.current(target, REMOTE_TYPED_FOLDER, path))
      machineSourcesRef.current.set(target.route, held)
    }
    return held
  }
  // A project carries the machine it is on. One of another machine's picked
  // after the door opened (its row in the project list here) moves the chat to
  // that machine, in that folder, as the door opened on one does above; the
  // launch is then that machine's `conversation.create`. Keyed on the folder
  // changing, so This device picked over it is not undone while the host
  // rescopes the door.
  const scopeFolderSeenRef = React.useRef(scopeFolder)
  React.useEffect(() => {
    if (scopeFolderSeenRef.current === scopeFolder) return
    const far = farFolderOf(scopeFolder)
    const entry = far
      ? environments.find(
          (candidate) => !environmentOnThisComputer(candidate) && environmentRouteOf(candidate) === far.route,
        )
      : undefined
    // A machine not listed yet is waited for, as on opening.
    if (far && !entry && environments.length === 0) return
    scopeFolderSeenRef.current = scopeFolder
    if (!far || !entry || !remoteSelectable || (chatOnly && !remoteSchedulable)) return
    seededFolderRef.current = far
    pickRemoteMachineRef.current({ route: far.route, name: entry.displayName }, undefined, false)
  }, [scopeFolder, remoteSelectable, chatOnly, remoteSchedulable, environments])
  // The picked project's checkout facts,
  // read over `workspace.checkout` the moment a project is chosen — keyed on
  // the machine and the project, so a re-pick re-reads and a browse settling
  // does not. A refusal (a read-only pairing, a machine gone quiet) leaves the
  // branch unnamed rather than guessed.
  const remoteRoute = remoteTarget?.target.route ?? null
  const remoteMachineName = remoteTarget?.target.name ?? ''
  // `workspace.checkout` is keyed by workspace id, and a project's seat is one
  // of the chats standing in it — every chat in a folder answers for the folder.
  const remotePickedId = remoteTarget?.picked?.workspaceId || null
  React.useEffect(() => {
    if (!remoteRoute || !remotePickedId) return
    let cancelled = false
    void environmentWorkspaceCheckout({ route: remoteRoute, name: remoteMachineName }, remotePickedId)
      .then((result) => {
        if (cancelled) return
        if (result.ok) rememberCheckout(remoteRoute, remotePickedId, result.checkout)
        setRemoteTarget((current) => {
          if (current?.target.route !== remoteRoute || current.picked?.workspaceId !== remotePickedId) return current
          return { ...current, checkout: result.ok ? result.checkout : null }
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [remoteRoute, remoteMachineName, remotePickedId])
  // The folder typed for the machine aimed at, as it is sent: no trailing slash.
  const typingFolder = remoteTarget !== null && isRemoteTypedFolder(remoteTarget.picked)
  const typedFolderSent = typedFolder.trim().replace(/(.)[\\/]+$/u, '$1')
  const folderProblem = typingFolder ? typedFolderProblem(typedFolder, remoteMachineName) : null
  // Whether that folder is a git repository there, asked of that machine once the typing pauses.
  const [typedFolderGit, setTypedFolderGit] = React.useState<{ key: string; git: boolean } | null>(null)
  const typedFolderKey = typingFolder && !folderProblem && remoteRoute ? `${remoteRoute}\u0000${typedFolderSent}` : null
  // The typed folder, once its machine says it is a repository there, is the
  // project whose Worktree memory New chat follows.
  const typedRepository =
    typedFolderKey !== null && typedFolderGit?.key === typedFolderKey && typedFolderGit.git ? typedFolderSent : null
  React.useEffect(() => {
    setSettledTypedFolder(typedRepository)
  }, [typedRepository])
  React.useEffect(() => {
    if (!typedFolderKey || !remoteRoute) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void environmentFolderIsRepository({ route: remoteRoute, name: remoteMachineName }, typedFolderSent).then(
        (git) => {
          if (!cancelled) setTypedFolderGit({ key: typedFolderKey, git })
        },
      )
    }, MACHINE_FOLDER_SETTLE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [typedFolderKey, remoteRoute, remoteMachineName, typedFolderSent])
  // Which agent CLIs the machine the chat runs on has: a WSL distribution's
  // own probe, or another environment's own Studio's. Never this computer's
  // list for a chat on another machine.
  React.useEffect(() => {
    const far = remoteRoute ? { route: remoteRoute, name: remoteMachineName } : null
    if (!far && (!isWslHostId(hostId) || !windowHasStudio())) {
      setHostAvailability(null)
      return
    }
    let cancelled = false
    const machine = far?.route ?? hostId
    setHostAvailability({ machine, map: {}, status: 'loading' })
    const clis = catalogIds.split('\u0000').filter(Boolean)
    const asked: Promise<AgentCliAvailabilityMap | null> = far
      ? environmentAgentAvailability(far, clis)
      : extensionsApi
          .pluginsDetectAvailability({
            cliRuntimes: Object.fromEntries(
              clis.map((cli) => [cli, { command: hostSettings?.[hostId]?.cliCommands?.[cli] ?? '', hostId }]),
            ),
          })
          .then((result) => (result.ok ? result.availability : null))
    void asked
      .then((map) => {
        if (map) rememberClis(machine, map)
        if (!cancelled) setHostAvailability({ machine, map: map ?? {}, status: map ? 'ready' : 'error' })
      })
      .catch(() => {
        if (!cancelled) setHostAvailability({ machine, map: {}, status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [remoteRoute, remoteMachineName, hostId, hostSettings, catalogIds])
  const activeBranch = useWorkspaceStore((s) => {
    const ws = s.workspaces.find((w) => w.id === workspaceId)
    return ws ? (resolveWorkspaceWorktree(ws)?.branch ?? null) : null
  })
  // A branch belongs to the workspace's own checkout; a chat scoped to another
  // project is not on it, and printing it there would be a lie.
  const branch = folderPath !== undefined && folderPath !== activeWorkspaceRoot ? null : activeBranch
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)

  const [prompt, setPrompt] = React.useState(() => editing?.prompt ?? draft?.prompt ?? '')
  // Where the caret is, as the field last said, with the draft it said it of.
  // A draft set from here (a card, a pick) puts the field's caret at its end,
  // which is where a caret for a draft the field has not spoken of is taken to
  // be. A pick that wants it elsewhere asks through `pendingCaretRef`.
  const [promptCaretAt, setPromptCaretAt] = React.useState<{ value: string; caret: number } | null>(null)
  const promptCaret = promptCaretAt?.value === prompt ? promptCaretAt.caret : prompt.length
  const pendingCaretRef = React.useRef<number | null>(null)
  // Dictation into the message box is set further down, once the machine is
  // known. Enter, the send and Esc reach it first, and the typed suggestions
  // rest while it records or while its text is on the way.
  const dictationRef = React.useRef<DictationBinding | null>(null)
  const [dictationBusy, setDictationBusy] = React.useState(false)
  const [enginePopoverOpen, setEnginePopoverOpen] = React.useState(false)
  // The hidden file input the "+" menu's Attach files row clicks. The menu
  // and the skills picker it opens over the same "+" are `ComposerPlusMenu`.
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  // Whether the folder a worktree would be cut from is in a git repository,
  // and which folder that answer is for.
  const [gitRepoOf, setGitRepoOf] = React.useState<{ folder: string; git: boolean } | null>(null)
  // Replacing the static box, the panel draws the cards the box was drawn
  // with: different cards under the same composer would be a visible swap.
  const [seed] = React.useState(() => (bootComposer ? bootComposerSeed() : null) ?? newSuggestionSeed())
  const promptRef = React.useRef<ComposerFieldHandle>(null)

  // ── Images pasted or dropped into the prompt box ──────────────────────────
  // Each image is held as a file on this computer. A chat's first message
  // carries it as an image, read from that file the way a later message's
  // pasted path is; a CLI agent's prompt is text retyped into its terminal, so
  // there the path joins the prompt, the same shape as a drop onto a running
  // terminal. A file dropped from the OS already has a path; a pasted
  // screenshot (or an image dragged out of a browser) exists only as bytes and
  // is saved to a temp file first. Either way the box shows the image, not the
  // path: the thumbnail is the attachment.
  const [attachNote, setAttachNote] = React.useState<string | null>(null)
  const [images, setImages] = React.useState<PromptImage[]>(() => draft?.images ?? [])
  // Files attached by path: cards in the box. A chat on this computer sends
  // them as its first message's `files`, beside the words. A chat on another
  // machine or in a WSL distribution, and a schedule anywhere, sends them up
  // to the machine that runs it, which keeps them. A terminal agent is typed
  // them after the words as their paths when it starts (`typedFiles`).
  const [files, setFiles] = React.useState<string[]>(() => draft?.files ?? [])
  // The pictures and files a schedule being edited already keeps, on the
  // machine that runs it: chips that can be taken off. New ones join
  // `images` and `files`, and are sent up when the edit is saved.
  const [keptFiles, setKeptFiles] = React.useState<ScheduledAgentFile[]>(() => editing?.attachments ?? [])
  // Where a drop makes a card at all: a chat or agent starting on this
  // computer, in a window that reads a file's path. One starting on an SSH
  // machine, a paired machine or a WSL distribution — or from the tab strip
  // into a workspace that runs on one — reads no file off this disk by its
  // path, so there a file is typed as its path, as it always was, and main is
  // not told about it.
  const tabChat = usePaneChat(workspaceId)
  const tabHostId = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.hostId ?? null) // chat-locality-allow: a file dropped on a chat whose terminals run in WSL is typed as its path
  const tabWorkspaceRunsHere = chatRunsHere(tabChat.environment, tabHostId)
  // A chat or a schedule takes its files wherever it runs: they are sent up
  // to the machine that runs it, so there a file is a card too. Only a
  // terminal agent in a WSL distribution is typed their paths, which it reads
  // through the distribution's view of this computer's drives.
  const filesAsCards =
    clientSupports('drag-paths') &&
    (hostChoosable || joinsChat || tabWorkspaceRunsHere) &&
    ((!remoteTarget && hostId === LOCAL_HOST_ID) ||
      scheduled ||
      remoteTarget !== null ||
      (isWslHostId(hostId) && isChatLaunch && !extensionMode))
  const [attachingCount, setAttachingCount] = React.useState(0)

  // Write-through to the parked draft: every change the person makes is safe
  // the moment it is made, so an unmount from any direction loses nothing.
  React.useEffect(() => {
    if (!draftKey) return
    writeNewChatDraft(draftKey, {
      prompt,
      images,
      files,
      selection,
      // Written back as it stands, which is null from the moment the person
      // picks an engine of their own: parking a retired one would reinstate it
      // on the next visit.
      engine: composer.openingEngine,
      skills: composer.skills,
      mcpServers: composer.mcpServers,
      worktreeName: composer.worktreeName,
      // The draft's kind: a scheduled agent's stays one when it is reopened
      // from the Drafts list. The mode, not whether scheduling is offered this
      // moment: the offer waits on the engine list, and a draft must not turn
      // into a chat because it was written before that arrived.
      schedule: mode === 'scheduled' ? { cron, once } : null,
    })
  }, [
    draftKey,
    prompt,
    images,
    files,
    selection,
    composer.openingEngine,
    composer.skills,
    composer.mcpServers,
    composer.worktreeName,
    mode,
    cron,
    once,
  ])

  const insertPromptPath = (dropped: string) => {
    // A file from the machine this chat starts on is typed as that machine
    // spells it: the agent runs there, not on this computer.
    const path = (remoteRoute ? paneSpellingOf(remoteRoute)?.toMachine(dropped) : null) ?? dropped
    setPrompt((current) =>
      current.length === 0 || /\s$/.test(current) ? `${current}${quotePath(path)} ` : `${current} ${quotePath(path)} `,
    )
    promptRef.current?.focus()
  }

  // A drop, whatever it carries: a file from the system is a card where
  // `filesAsCards`, and typed as its path elsewhere; one from the studio's own
  // panes is typed as its path, the way a drop onto a terminal would be; images
  // attach; a file with no path is uploaded where the shell can (a browser) and
  // typed as the server's path, and is otherwise refused with a message rather
  // than swallowed — beside images that did attach as much as alone. Files
  // picked through "Attach files" and pasted files are taken the same way.
  const fileSorting = { attachImages: true, attachByPath: filesAsCards }
  const dropFiles = (data: DataTransfer) => takeFiles(sortDroppedFiles(data, fileSorting))
  const takeFiles = ({ paths, files: attached, images, pathless }: DroppedFiles) => {
    for (const path of paths) insertPromptPath(path)
    if (attached.length > 0) setFiles((current) => [...new Set([...current, ...attached])])
    if (images.length > 0) void attachDroppedFiles(images)
    else setAttachNote(null)
    // No path here: a browser uploads them and types the server's paths.
    if (pathless.length > 0)
      void pathsForPathlessFiles(pathless).then(({ paths: uploaded, message }) => {
        for (const path of uploaded) insertPromptPath(path)
        if (message) setAttachNote(message)
      })
    promptRef.current?.focus()
  }

  // A chat's first message carries at most so many images, as every later one
  // does: refused here, with the reason, rather than by the chat once it has
  // started. Counted against what is staged and what is still being read.
  const attachDroppedFiles = async (files: File[]) => {
    let refusal: string | null = null
    const readable: File[] = []
    for (const file of files) {
      const rejection = attachmentRejection(file, images.length + attachingCount + readable.length)
      if (rejection) refusal ??= rejection
      else readable.push(file)
    }
    setAttachNote(refusal)
    for (const file of readable) {
      const existingPath = window.api.getPathForFile(file)
      setAttachingCount((count) => count + 1)
      try {
        // The bytes a paired machine is sent, read the way the chat's own
        // composer reads an image: shrunk to the edge a vision model uses.
        // Claude refuses an image over 2000px a side once a thread holds more
        // than 20, and from then on every turn of that chat fails.
        const attachment = await readImageAttachment(file, file.name)
        // The file a chat on this computer reads is the one dropped, or the
        // image as it came, saved; it is shrunk when that chat reads it.
        const path = existingPath || (await filesApi.saveDroppedImage(await readFileAsBase64(file)))
        // The slice holds the cap under overlapping batches (a paste landing
        // while a drop is still reading); the check above already said why.
        setImages((current) =>
          [...current, { ...attachment, id: `${Date.now()}-${current.length}-${file.name}`, path }].slice(
            0,
            MAX_ATTACHMENTS_PER_TURN,
          ),
        )
      } catch (error) {
        // Shown verbatim under the box.
        setAttachNote(
          error instanceof Error
            ? error.message
            : appCopy.workspace.agentComposer.newAgentPanel.couldNotAttachThatImage,
        )
      } finally {
        setAttachingCount((count) => count - 1)
      }
    }
    promptRef.current?.focus()
  }

  // A paste that is only paths to images outside the project attaches those
  // images, read now: the file may be a screenshot's temporary copy the system
  // clears minutes later, and the copy saved here is the one the prompt names
  // at launch. One that cannot be read goes back in as the text it was, with
  // the reason.
  const attachPastedPaths = async (paths: string[], text: string, selectionStart: number, selectionEnd: number) => {
    setAttachNote(null)
    setAttachingCount((count) => count + paths.length)
    let read: Awaited<ReturnType<typeof readPastedImagePaths>>
    try {
      read = await readPastedImagePaths(paths)
    } finally {
      setAttachingCount((count) => count - paths.length)
    }
    if (read.ok) {
      await attachDroppedFiles(read.files)
      return
    }
    setPrompt((current) => current.slice(0, selectionStart) + text + current.slice(selectionEnd))
    setAttachNote(read.message)
    promptRef.current?.focus()
  }

  const removeImage = (id: string) => setImages((current) => current.filter((image) => image.id !== id))
  const removeFile = (path: string) => setFiles((current) => current.filter((entry) => entry !== path))
  // The words with the file cards typed after them as their paths, for a start
  // that carries text alone: a terminal agent, a schedule, another machine.
  // `spell` writes each path as the machine the agent runs on reads it.
  const typedFiles = (words: string, spell: (path: string) => string = (path) => path) =>
    [words, ...files.map((path) => quotePath(spell(path)))].filter(Boolean).join(' ')

  // A plain shell launches no CLI, so it wears no CLI chip. A chat agent is a
  // CLI too — the same one, driven as a chat — so it wears the same chip and
  // opens the same picker, with the rail narrowed to the CLIs that have a chat
  // runtime (`composer.optionsFor`).
  const launchCli: AgentCli | null = selection.kind === 'terminal' ? null : composer.selectionCli
  const pickerOptions = composer.optionsFor(selection)
  // The permission menu from the keyboard (`chat.permissionMode.open`): opens
  // the engine picker when it is shut and presses its permission chip. It does
  // nothing where the picker holds no permission menu: a plain shell, a picker
  // with no runtime to list, or a runtime with no modes to pick. Opening the
  // picker there would only show the models. The ref lets the composer's
  // one-time registration reach the current opener.
  const permissionShortcut = usePermissionMenuShortcut(enginePopoverOpen, () => setEnginePopoverOpen(true))
  const permissionModeOptions = usePermissionModeOptions(launchCli, isChatLaunch ? 'chat' : 'terminal')
  const permissionMenuOffered = launchCli !== null && pickerOptions.length > 0 && permissionModeOptions.length > 0
  const openPermissionMenu = React.useCallback(() => {
    if (permissionMenuOffered) permissionShortcut()
  }, [permissionMenuOffered, permissionShortcut])
  const openPermissionMenuRef = React.useRef(openPermissionMenu)
  openPermissionMenuRef.current = openPermissionMenu
  // No installed CLI can run as a chat: the Chat agent choice has nothing to
  // start, and says so with the install route rather than a dead chip.
  const chatUnavailable = isChatLaunch && composer.catalogStatus === 'ready' && pickerOptions.length === 0
  // Only a terminal launch runs a command line, so only it has one to preview.
  const commandCli: AgentCli | null = selection.kind === 'general' ? launchCli : null
  const engineNames = composer.engineNamesFor(selection)
  const model = launchCli ? composer.modelForSelection(selection, launchCli) : undefined
  const reasoning = launchCli ? composer.reasoningForSelection(selection, launchCli) : undefined
  // Permissions are a property of the CLI (owner ruling 2026-09-24): the preset
  // this launch runs on is the one stored for the picked runtime, whichever of
  // its models is picked, and the host's `permissionPreset` is only the
  // app-wide default a CLI nobody has set still resolves to. A terminal or a
  // conversation has no CLI and no permission flag, so it simply reads the
  // fallback and shows no control.
  //
  // A remote machine takes the same preset (owner ruling 2026-09-27: every
  // surface may spawn in bypass), and it travels explicitly, so the agent over
  // there runs on the choice this launcher shows rather than on that machine's
  // own default. Everything the surface says about permissions — the chip, the
  // command-line preview, what the launch carries — reads THIS, never the prop.
  const effectivePreset = useCliPermissionPreset(launchCli, permissionPreset)
  // The CLI's own mode chosen beside it (Claude Code's Accept edits), which the
  // preview renders. A scheduled agent and a launch on another machine carry
  // the preset alone, and run its own mode.
  const effectiveMode = useCliPermissionMode(launchCli)

  // ── The skill trigger ────────────────────────────────────────────────────
  // A chat carries skills as attachments rather than a typed invocation, the
  // same chips the "+" menu adds, so `/` opens the picker and a pick becomes a
  // chip, whichever runtime the chat runs on. A terminal agent has its CLI's
  // own `/` picker once it starts, so its prompt here opens none.
  const skillIntegration = React.useMemo(() => {
    if (!commandCli) return undefined
    return pluginCatalogEntries.find((entry) => entry.id === commandCli)?.skillIntegration
  }, [commandCli, pluginCatalogEntries])
  const mentionPrefix = resolveSkillMentionPrefix(skillIntegration)
  const skillMarker = selection.kind === 'conversation' ? '/' : undefined

  // `/schedule every weekday at 9`: the schedule said where the cursor is.
  // Offered wherever scheduling is, from a chat launch too — picking a
  // schedule is what switches the door to Scheduled agent.
  const [slashDismissed, setSlashDismissed] = React.useState(false)
  const slashRef = React.useRef<ScheduleSlashPickerHandle | null>(null)
  const slashQuery = React.useMemo(() => {
    if (!scheduleOffered || editing || slashDismissed) return null
    const match = SCHEDULE_COMMAND.exec(prompt)
    return match ? (match[1] ?? '') : null
  }, [editing, prompt, scheduleOffered, slashDismissed])
  // A dismissal holds for that `/schedule`, not for the next one typed.
  React.useEffect(() => {
    if (slashDismissed && !SCHEDULE_COMMAND.test(prompt)) setSlashDismissed(false)
  }, [prompt, slashDismissed])
  const applySlashSchedule = React.useCallback((picked: { cron: string }) => {
    setPrompt((current) => current.replace(SCHEDULE_COMMAND, '').trimEnd())
    setMode('scheduled')
    setCron(picked.cron)
    setOnce(null)
    promptRef.current?.focus()
  }, [])

  // The type-ahead opens on a marker at a token boundary — the start of the
  // draft, of any line, or after a space — with the caret in the token, and a
  // pick replaces that token alone. Esc keeps it shut for the token it was
  // pressed in; a token no skill matches closes it until the next keystroke.
  const [mentionDismissedAt, setMentionDismissedAt] = React.useState<number | null>(null)
  const [mentionEmpty, setMentionEmpty] = React.useState(false)
  const mentionRef = React.useRef<InlineSkillPickerHandle | null>(null)
  const mentionToken = React.useMemo(
    () => (skillMarker && slashQuery === null ? composerTokenAt(prompt, promptCaret, skillMarker) : null),
    [prompt, promptCaret, skillMarker, slashQuery],
  )
  const mentionStart = mentionToken?.range.start ?? null
  React.useEffect(() => {
    if (mentionDismissedAt !== null && mentionStart !== mentionDismissedAt) setMentionDismissedAt(null)
  }, [mentionDismissedAt, mentionStart])
  const mentionQuery =
    mentionToken && !mentionEmpty && mentionToken.range.start !== mentionDismissedAt ? mentionToken.query : null
  const dismissMention = React.useCallback(() => setMentionDismissedAt(mentionStart), [mentionStart])

  // Put the caret where a pick asked once the rewritten draft has rendered.
  React.useEffect(() => {
    const caret = pendingCaretRef.current
    if (caret === null) return
    pendingCaretRef.current = null
    promptRef.current?.focus()
    promptRef.current?.setSelectionRange(caret, caret)
    setPromptCaretAt({ value: prompt, caret })
  }, [prompt])

  const replaceMentionToken = (text: string) => {
    if (!mentionToken) return
    const { start, end } = mentionToken.range
    // A space already after the token is reused rather than doubled.
    const tail = text.endsWith(' ') && /^\s/u.test(prompt.slice(end)) ? end + 1 : end
    pendingCaretRef.current = start + text.length
    setPrompt(prompt.slice(0, start) + text + prompt.slice(tail))
  }

  const applySkillMention = (skill: WorkspaceSkill) => {
    if (!composer.skills.some((entry) => entry.id === skill.id)) composer.setSkills([...composer.skills, skill])
    replaceMentionToken('')
  }

  // Switching CLIs re-renders mentions already typed in the new one's form.
  const previousPrefix = React.useRef(mentionPrefix)
  React.useEffect(() => {
    const before = previousPrefix.current
    previousPrefix.current = mentionPrefix
    if (!before || !mentionPrefix || before === mentionPrefix) return
    setPrompt((current) =>
      current.replace(new RegExp(`(^|\\s)\\${before}([A-Za-z0-9._-]+)`, 'g'), `$1${mentionPrefix}$2`),
    )
  }, [mentionPrefix])

  // The folder a chat's worktree would be cut from here: the project.
  // "No project" is a folder the app made, not a checkout, even where the
  // home folder above it happens to be a repository.
  const worktreeSource = remoteTarget || projectless ? null : (workspaceRoot ?? null)
  // Worktree is offered only inside a git repo: absent, not disabled.
  React.useEffect(() => {
    let cancelled = false
    if (!worktreeSource) return
    void gitApi
      .getGitRepoRoot(worktreeSource)
      .then((root) => {
        if (!cancelled) setGitRepoOf({ folder: worktreeSource, git: Boolean(root) })
      })
      .catch(() => {
        if (!cancelled) setGitRepoOf({ folder: worktreeSource, git: false })
      })
    return () => {
      cancelled = true
    }
  }, [worktreeSource])
  const worktreeSourceIsGitRepo = worktreeSource !== null && gitRepoOf?.folder === worktreeSource && gitRepoOf.git

  // Another machine cuts a chat's worktree itself, from its own pool, named
  // as asked, where the project it served, or the folder typed for it, is a
  // git repository there.
  const remoteWorktreeOffered =
    !extensionMode &&
    // An agent that joins a chat runs in the chat's folder.
    !joinsChat &&
    (typingFolder
      ? typedFolderKey !== null && typedFolderGit?.key === typedFolderKey && typedFolderGit.git
      : remoteTarget?.checkout?.git === true)
  // Worktree is offered only inside a git repository, for an agent: absent,
  // not disabled. A repository here; on another machine, one there. An
  // extension's folder is new.
  const worktreeOffered = remoteTarget
    ? remoteWorktreeOffered
    : !extensionMode && selection.kind !== 'terminal' && worktreeSourceIsGitRepo
  // The worktree a chat started here will run in is made while the person
  // types, so Enter finds it ready: Worktree on with no name typed (a name is
  // its own branch, made on Enter), for a chat that starts now. Another
  // machine cuts its own when the chat starts there, so it reserves none.
  // A chat agent in a WSL distribution is started by that distribution, which
  // cuts its own worktree: none is held here for it.
  const startsInDistribution = isWslHostId(hostId) && selection.kind === 'conversation'
  useNewChatWorktreeReservation({
    enabled:
      worktreeOffered &&
      !remoteTarget &&
      !startsInDistribution &&
      composer.worktreeName === '' &&
      !scheduled &&
      !editing,
    folderPath: worktreeSource,
    hostId: hostChoosable ? hostId : null,
  })
  // The chat Enter opens is drawn with code New chat does not use, so it is
  // fetched while the person types: a window's first chat then draws at once
  // instead of through the fallbacks React holds for 300 ms. After the door's
  // own first paint, which it must not slow.
  React.useEffect(() => {
    const timer = window.setTimeout(preloadAgentPanelChunks, PRELOAD_CHAT_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [])
  // The chip starts on at the door, so a launch it is not offered for drops
  // the worktree rather than carrying one nobody could see: a folder that is
  // not a git repository would fail to make it and keep the chat from
  // starting, and an older paired machine would ignore it.
  const buildLaunchConfirm = (target: AgentComposerSelection): AgentComposerConfirm => {
    const confirm = composer.buildConfirm(target)
    if (worktreeOffered || confirm.kind === 'terminal' || !confirm.worktree) return confirm
    const { worktree: _notOffered, ...rest } = confirm
    return rest
  }

  // What this tab holds, for a refusal to hand back once the panel has gone.
  // The engine is named in full, as the remembered one may move meanwhile.
  const tabDraft = (): NewChatDraft => {
    const confirm = buildLaunchConfirm(selection)
    return {
      folderPath: null,
      prompt,
      images,
      files,
      selection,
      engine:
        composer.openingEngine ??
        (confirm.kind !== 'terminal' && confirm.cli
          ? { cli: confirm.cli, model: confirm.model ?? null, reasoning: confirm.reasoning ?? null }
          : null),
      skills: composer.skills,
      mcpServers: composer.mcpServers,
    }
  }
  React.useEffect(() => {
    if (tabId && heldTabDraft(tabId)) updateTabDraft(tabId, tabDraft())
  })

  // ── What a launch would run, for Start's hover ───────────────────────────
  const [commandLine, setCommandLine] = React.useState<LaunchCommandLineState>({ status: 'idle' })
  const previewInput = React.useMemo(
    () => ({
      cli: commandCli,
      model,
      reasoning,
      permissionPreset: effectivePreset,
      ...(effectiveMode ? { permissionMode: effectiveMode } : {}),
      runtime: commandCli
        ? isWslHostId(hostId)
          ? { command: hostSettings?.[hostId]?.cliCommands[commandCli] ?? '', hostId }
          : cliRuntimes?.[commandCli]
        : undefined,
    }),
    [cliRuntimes, commandCli, effectiveMode, effectivePreset, hostId, hostSettings, model, reasoning],
  )
  const previewKey = launchCommandLineKey(previewInput)
  React.useEffect(() => {
    const request = launchPreviewRequest(previewInput)
    if (!request) {
      setCommandLine({ status: 'idle' })
      return
    }
    let cancelled = false
    void extensionsApi
      .agentLaunchPreview(request)
      .then((result) => {
        if (cancelled) return
        setCommandLine(
          result.ok ? { status: 'ready', preview: result.preview } : { status: 'error', message: result.message },
        )
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setCommandLine({
          status: 'error',
          message:
            error instanceof Error
              ? error.message
              : appCopy.workspace.agentComposer.newAgentPanel.couldNotReadThisAgent,
        })
      })
    return () => {
      cancelled = true
    }
    // previewKey is previewInput's identity; the object would re-run every render.
  }, [previewKey])

  // The tasks that type themselves into the empty box, in the order of the
  // tab's draw; each shows its title, and Tab gives its whole prompt.
  const suggestions = React.useMemo(() => drawSuggestions(seed), [seed])
  const suggestionTitles = React.useMemo(() => suggestions.map((entry) => entry.title), [suggestions])

  // ── Extension ─────────────────────────────────────────────────────────────
  // An extension is made in a folder of its own, never inside the project the
  // door is on (which says nothing about where an extension belongs). By
  // default that is a new folder, named as the chip is typed, in the
  // extensions home main keeps (Documents/BuildDog/Extensions). A folder
  // the person picks is the extension's instead, and its name is the id —
  // so picking one is naming it, and making the folder first is how to choose
  // both. What is at the folder is asked as the name changes, so a name
  // already taken is said before the press: an empty folder is filled, an
  // extension there is carried on, anything else is never written over.
  const [typedExtensionName, setExtensionName] = React.useState('')
  const [extensionFolder, setExtensionFolder] = React.useState<string | null>(null)
  const [extensionHome, setExtensionHome] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!extensionMode || !windowHasStudio()) return
    let cancelled = false
    void extensionsApi
      .extensionScaffoldHome()
      .then((home) => {
        if (!cancelled) setExtensionHome(home)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [extensionMode])
  const extensionName = extensionFolder ? extensionIdFromName(basename(extensionFolder)) : typedExtensionName
  const pickExtensionFolder = async (): Promise<void> => {
    const picked = await window.api.openDir(extensionHome ? { defaultPath: extensionHome } : undefined)
    if (picked) setExtensionFolder(picked)
  }
  const [allIdeas, setAllIdeas] = React.useState(false)
  const extensionNameProblem =
    extensionFolder && extensionName === ''
      ? appCopy.workspace.agentComposer.newAgentPanel.nameTheFolderWithLetters
      : extensionName === ''
        ? null
        : extensionIdProblem(extensionName)
  const [extensionTarget, setExtensionTarget] = React.useState<{
    key: string
    state: ExtensionScaffoldTargetState
  } | null>(null)
  const extensionTargetKey =
    extensionMode && extensionName && !extensionNameProblem ? `${extensionFolder ?? ''}\u0000${extensionName}` : null
  React.useEffect(() => {
    if (!extensionTargetKey || !windowHasStudio()) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void extensionsApi
        .extensionScaffoldTarget({ id: extensionName, ...(extensionFolder ? { folder: extensionFolder } : {}) })
        .then((target) => {
          if (!cancelled && target) setExtensionTarget({ key: extensionTargetKey, state: target.state })
        })
        .catch(() => undefined)
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
    // extensionTargetKey is (extensionFolder, extensionName); listing them too would ask twice.
  }, [extensionTargetKey])
  const extensionTargetState = extensionTarget?.key === extensionTargetKey ? extensionTarget.state : null
  // The folder the extension will be in, as the strip shows it.
  const extensionFolderShown =
    extensionFolder ?? (extensionHome ? pathJoin(extensionHome, extensionName || 'extension-name') : null)
  // The end of that path: the folder and its parent for one picked, and from
  // BuildDog on for a new one in the home, which says whose folder it is.
  const extensionFolderLabel = extensionFolderShown
    ? extensionFolderShown
        .split(/[\\/]+/)
        .filter(Boolean)
        .slice(extensionFolder ? -2 : -3)
        .join('/')
    : null
  const extensionNote = extensionNameProblem
    ? extensionNameProblem
    : extensionTargetState === 'taken'
      ? extensionFolder
        ? appCopy.workspace.agentComposer.newAgentPanel.alreadyHasFilesInIt(basename(extensionFolder))
        : appCopy.workspace.agentComposer.newAgentPanel.theExtensionsFolderAlreadyHas(extensionName)
      : extensionTargetState === 'installed'
        ? appCopy.workspace.agentComposer.newAgentPanel.anExtensionNamedIsAlreadyInstalled(
            extensionName,
            Boolean(extensionFolder),
          )
        : extensionTargetState === 'no_parent'
          ? appCopy.workspace.agentComposer.newAgentPanel.thatFolderIsNotThere
          : null
  // Everything the extension needs before ⏎: a name that is free (or an
  // extension to carry on), and something to build.
  const extensionReady =
    !extensionMode ||
    (extensionName !== '' &&
      !extensionNameProblem &&
      (extensionTargetState === 'free' || extensionTargetState === 'extension') &&
      prompt.trim() !== '')
  // Words put in the box for the person to carry on from: the caret at their end.
  const fillPrompt = (text: string): void => {
    setPrompt(text)
    window.requestAnimationFrame(() => {
      const field = promptRef.current
      if (!field) return
      field.focus()
      field.setSelectionRange(text.length, text.length)
    })
  }
  const pickIdea = (idea: ExtensionIdea): void => fillPrompt(idea.prompt)
  // Every chat runtime runs on a WSL machine as well as on this one, so the
  // machine never keeps a chat from starting (owner ruling 2026-10-01).
  const canLaunch =
    composer.visibleRows.some((row) => rowMatchesSelection(row, selection)) &&
    (!isChatLaunch || (conversationWorkspaceSupported && pickerOptions.length > 0))

  // ── Scheduling ────────────────────────────────────────────────────────────
  // What a scheduled agent is made of is exactly what this launch would start
  // now — the machine, project, CLI, model, preset, skills, MCP servers and
  // worktree on screen — plus the schedule in the tray. Main owns the list;
  // the door closes on the card it lands as.
  const [scheduleBusy, setScheduleBusy] = React.useState(false)
  // Why the last run did not start, until the person has seen it here.
  // Every scheduled agent paused at once: said over the editor of any of them.
  const scheduledPausedAll = useScheduledAgentsPause()
  const [lastRunFailure, setLastRunFailure] = React.useState<string | null>(() =>
    editing?.lastRun && !editing.lastRun.ok && (editing.lastFailureSeenAt ?? 0) < editing.lastRun.at
      ? editing.lastRun.message
      : null,
  )
  const editingId = editing?.id ?? null
  React.useEffect(() => {
    // A paired machine keeps its own record of what was seen there.
    if (editingId && lastRunFailure && !editingRemote) {
      void schedulesApi.markScheduledAgentFailureSeen(editingId).catch(() => {})
    }
    // Once, on open: seeing it here is what the card's "Failed" was waiting for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId])

  // One command id per schedule asked of another machine, kept while the
  // draft is the same: a retry after an answer that did not come in time is
  // answered there from the first try's receipt, and makes no second
  // schedule. A changed draft is another command; a saved one is done.
  const remoteCommandRef = React.useRef<{ draft: string; id: string } | null>(null)
  const remoteCommandId = (where: unknown, draft: unknown): string => {
    const key = JSON.stringify([where, draft])
    if (remoteCommandRef.current?.draft !== key) remoteCommandRef.current = { draft: key, id: environmentCommandId() }
    return remoteCommandRef.current.id
  }
  const remoteCommandDone = () => {
    remoteCommandRef.current = null
  }

  // The pictures and files a schedule keeps, as this composer holds them: the
  // new ones it sends up, and (for an edit) the ones it still keeps.
  const scheduleFileSources = (): ScheduleFileSource[] => [
    ...images.map((image) => ({
      kind: 'picture' as const,
      mediaType: image.mediaType,
      dataBase64: image.dataBase64,
      byteLength: image.byteLength,
      ...(image.name ? { name: image.name } : {}),
    })),
    ...files.map((path) => ({ kind: 'file' as const, path })),
  ]
  const scheduleFilesEditOf = (): ScheduleFilesEdit => ({
    keep: keptFiles.map((file) => file.id),
    add: scheduleFileSources(),
  })
  // What tells one try of a schedule's pictures and files from another, for its command id.
  const scheduleFilesKey = () => [...images.map((image) => image.id), ...files, ...keptFiles.map((file) => file.id)]

  // A scheduled agent on another machine: its project there (or a folder
  // there, as that machine spells it), and its scheduler, which starts each
  // run whether or not this computer is awake. Saved there, it is that
  // machine's from the first, never in this desktop's store; a machine not
  // reached now refuses it in words, and nothing is made there on its return.
  const scheduleOnEnvironment = async (text: string, on: RemoteTargetState) => {
    const machineName = on.target.name
    const picked = on.picked
    const folder = isRemoteTypedFolder(picked) ? typedFolderSent : null
    if (!picked || isRemoteNoProject(picked) || (folder !== null && folderProblem)) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.chooseAProject,
        description: folderProblem ?? appCopy.workspace.agentComposer.newAgentPanel.schedulesOnRunInA(machineName),
      })
      return
    }
    const body = text.trim()
    if (!body) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.sayWhatItShouldDo,
        description: appCopy.workspace.agentComposer.newAgentPanel.eachRunStartsFromThis,
      })
      promptRef.current?.focus()
      return
    }
    if (once !== null && once <= Date.now()) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.pickATimeAhead,
        description: appCopy.workspace.agentComposer.newAgentPanel.thatTimeHasAlreadyPassed,
      })
      return
    }
    const confirm = buildLaunchConfirm(selection)
    if (confirm.kind !== 'conversation' || !confirm.cli) return
    setScheduleBusy(true)
    try {
      const draft = {
        ...(folder !== null ? { workspaceRoot: folder } : { workspaceId: picked.workspaceId }),
        prompt: body,
        cron,
        timezone: scheduleTimezone,
        ...(once !== null ? { once } : {}),
        cli: confirm.cli,
        model: confirm.model ?? null,
        permissionPreset: effectivePreset,
        worktreeName: confirm.worktree ? confirm.worktree.name : null,
        skills: (confirm.skills ?? []).map((skill) => skill.id),
        mcpServers: composer.mcpServers.map((server) => server.id),
        ...scheduleLayoutTemplateMember,
      }
      // Its pictures and files are sent up to that machine, which keeps them.
      const result = await createPairedScheduledAgent(
        on.target,
        draft,
        remoteCommandId(on.target.route, { ...draft, files: scheduleFilesKey() }),
        scheduleFileSources(),
      )
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
          description: result.message,
        })
        return
      }
      remoteCommandDone()
      if (folder !== null) lastTypedFolders.set(on.target.route, folder)
      if (once === null) rememberSchedule(cron)
      onScheduled?.(result.agent)
    } catch (error) {
      showToast({
        tone: 'error',
        title: appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setScheduleBusy(false)
    }
  }

  // A paired machine's scheduled agent, saved there: what is on screen, on
  // the machine it runs on. Its project there stays unless another is picked.
  const saveRemoteEdit = async (text: string, agent: ScheduledAgentView, on: NonNullable<typeof editingRemote>) => {
    const machineName = on.machineName
    const body = text.trim()
    if (!body) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.sayWhatItShouldDo,
        description: appCopy.workspace.agentComposer.newAgentPanel.eachRunStartsFromThis,
      })
      promptRef.current?.focus()
      return
    }
    if (once !== null && once <= Date.now()) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.pickATimeAhead,
        description: appCopy.workspace.agentComposer.newAgentPanel.thatTimeHasAlreadyPassed,
      })
      return
    }
    const confirm = buildLaunchConfirm(selection)
    if (confirm.kind !== 'conversation' || !confirm.cli) return
    const picked = remoteTarget?.picked ?? null
    setScheduleBusy(true)
    try {
      const change = {
        id: agent.id,
        ...(remoteProjectMoved(picked, agent.folderPath) ? { workspaceId: picked.workspaceId } : {}),
        prompt: body,
        cron,
        timezone: scheduleTimezone,
        ...(once !== null ? { once } : {}),
        cli: confirm.cli,
        model: confirm.model ?? null,
        permissionPreset: effectivePreset,
        worktreeName: confirm.worktree ? confirm.worktree.name : null,
        skills: (confirm.skills ?? []).map((skill) => skill.id),
        mcpServers: composer.mcpServers.map((server) => server.id),
        ...scheduleLayoutTemplateMember,
      }
      const result = await updatePairedScheduledAgent(
        on.connectionId ? { id: on.connectionId, machineName } : { route: on.route, name: machineName },
        change,
        remoteCommandId(on.route, { ...change, files: scheduleFilesKey() }),
        scheduleFilesEditOf(),
      )
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: appCopy.workspace.agentComposer.newAgentPanel.notSaved,
          description: result.message,
        })
        return
      }
      remoteCommandDone()
      if (once === null) rememberSchedule(cron)
      onScheduled?.(result.agent)
    } catch (error) {
      showToast({
        tone: 'error',
        title: appCopy.workspace.agentComposer.newAgentPanel.notSaved,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setScheduleBusy(false)
    }
  }

  // A scheduled chat agent in a WSL distribution on this computer: saved by
  // the distribution's own BuildDog server, by its folder there, and run by
  // its scheduler, as an SSH machine's is. The folder is named as this
  // computer spells it, and this window's client of that server respells it
  // as the distribution does. It is never in this desktop's store, whose
  // runtime would refuse a chat agent there at every run.
  const scheduleInDistribution = async (
    text: string,
    folder: string,
    route: ExecutionHostId,
    confirm: Extract<AgentComposerConfirm, { kind: 'conversation' }> & { cli: AgentCli },
  ) => {
    // By the name that the owner gave the distribution, as the rest of the window names it.
    const machineName = nameMachine(
      { kind: 'wsl', hostId: route },
      hereEnvironments.find((entry) => environmentRouteOf(entry) === route)?.displayName ??
        executionHostLabel(route, 'win32'),
    )
    if (projectless) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.chooseAProject,
        description: appCopy.workspace.agentComposer.newAgentPanel.schedulesOnRunInA(machineName),
      })
      return
    }
    setScheduleBusy(true)
    try {
      const target = { route, name: machineName }
      // Its skills and MCP servers are the distribution's own, picked from its
      // lists, and its pictures and files are sent up to it, which keeps them.
      const draft = {
        workspaceRoot: folder,
        prompt: text.trim(),
        cron,
        timezone: scheduleTimezone,
        ...(once !== null ? { once } : {}),
        cli: confirm.cli,
        model: confirm.model ?? null,
        permissionPreset: effectivePreset,
        worktreeName: confirm.worktree ? confirm.worktree.name : null,
        skills: (confirm.skills ?? []).map((skill) => skill.id),
        mcpServers: composer.mcpServers.map((server) => server.id),
        ...scheduleLayoutTemplateMember,
      }
      const result = await createPairedScheduledAgent(
        target,
        draft,
        remoteCommandId(route, { ...draft, files: scheduleFilesKey() }),
        scheduleFileSources(),
      )
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
          description: result.message,
        })
        return
      }
      remoteCommandDone()
      if (once === null) rememberSchedule(cron)
      onScheduled?.(result.agent)
    } catch (error) {
      showToast({
        tone: 'error',
        title: appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setScheduleBusy(false)
    }
  }

  const schedule = async (text: string) => {
    if (!canLaunch || scheduleBusy) return
    if (editing && editingRemote) {
      await saveRemoteEdit(text, editing, editingRemote)
      return
    }
    if (remoteTarget && !editing) {
      await scheduleOnEnvironment(text, remoteTarget)
      return
    }
    const folder = workspaceRoot?.trim()
    if (!folder) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.chooseAProject,
        description: appCopy.workspace.agentComposer.newAgentPanel.aScheduledAgentStartsIts,
      })
      return
    }
    // The pictures and files go with it as attachments, never typed into its words.
    const body = text.trim()
    if (!body) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.sayWhatItShouldDo,
        description: appCopy.workspace.agentComposer.newAgentPanel.eachRunStartsFromThis,
      })
      promptRef.current?.focus()
      return
    }
    if (once !== null && once <= Date.now()) {
      showToast({
        tone: 'warn',
        title: appCopy.workspace.agentComposer.newAgentPanel.pickATimeAhead,
        description: appCopy.workspace.agentComposer.newAgentPanel.thatTimeHasAlreadyPassed,
      })
      return
    }
    const confirm = buildLaunchConfirm(selection)
    if (confirm.kind !== 'conversation' || !confirm.cli) return
    // A chat agent in a WSL distribution is that distribution's own chat, so
    // its schedule is that distribution's too: saved by its BuildDog server,
    // which runs it at its times, as a launch now is started there.
    if (!editing && isWslHostId(hostId)) {
      await scheduleInDistribution(text, folder, hostId, { ...confirm, cli: confirm.cli })
      return
    }
    const draftRecord: ScheduledAgentDraft = {
      prompt: body,
      schedule: { cron, timezone: scheduleTimezone, ...(once !== null ? { once } : {}) },
      folderPath: folder,
      // This PC is kept only where the folder would say otherwise.
      hostId: hostIdToRecord(hostId, folder) ?? null,
      cli: confirm.cli,
      cliModel: confirm.model ?? null,
      // The preset this launcher shows, recorded, so each run is the launch
      // the person saw rather than whatever the default is by then.
      permissionPreset: effectivePreset,
      skills: (confirm.skills ?? []).map((skill) => ({ id: skill.id, name: skill.name })),
      mcpServers: composer.mcpServers.map((server) => ({ id: server.id, name: server.name })),
      worktree: confirm.worktree ? { name: confirm.worktree.name } : null,
      ...scheduleLayoutTemplateMember,
    }
    setScheduleBusy(true)
    try {
      const result = editing
        ? await schedulesApi.updateScheduledAgent(editing.id, draftRecord, scheduleFilesEditOf())
        : await schedulesApi.createScheduledAgent(draftRecord, scheduleFileSources())
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: editing
            ? appCopy.workspace.agentComposer.newAgentPanel.notSaved
            : appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
          description: result.message,
        })
        return
      }
      if (once === null) rememberSchedule(cron)
      onScheduled?.(result.agent)
    } catch (error) {
      showToast({
        tone: 'error',
        title: editing
          ? appCopy.workspace.agentComposer.newAgentPanel.notSaved
          : appCopy.workspace.agentComposer.newAgentPanel.notScheduled,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setScheduleBusy(false)
    }
  }

  // Run now starts what is saved, not what is on screen: an unsaved edit is
  // still a question, and a run is an answer.
  const runSavedNow = async () => {
    if (!editing) return
    if (editingRemote) {
      const ran = await pairedScheduledAgentAction(editingTarget!, editing.id, 'run')
      showToast(
        ran.ok
          ? {
              tone: 'good',
              title: appCopy.workspace.agentComposer.newAgentPanel.started,
              description: remoteScheduleActionWords('run', editingRemote.machineName),
            }
          : { tone: 'error', title: appCopy.workspace.agentComposer.newAgentPanel.didNotRun, description: ran.message },
      )
      return
    }
    const result = await schedulesApi.runScheduledAgentNow(editing.id).catch((error: unknown) => ({
      ok: false as const,
      message: error instanceof Error ? error.message : String(error),
    }))
    if (!result.ok) {
      showToast({
        tone: 'error',
        title: appCopy.workspace.agentComposer.newAgentPanel.didNotRun,
        description: result.message,
      })
    } else if (!result.run.ok) {
      setLastRunFailure(result.run.message)
    } else {
      setLastRunFailure(null)
      // The run is a chat of its own, started in the background as every run
      // is, so the window stays on this editor; it lands first under Recent
      // runs below as soon as this window hears of it — the place to open it.
      showToast({
        tone: 'good',
        title: appCopy.workspace.agentComposer.newAgentPanel.started,
        description: appCopy.workspace.agentComposer.newAgentPanel.itsChatIsFirstUnder,
      })
    }
  }

  // Pause or resume the schedule being edited, where it runs.
  const setEditingPaused = async (agent: ScheduledAgentView, paused: boolean) => {
    if (!editingRemote) {
      await setScheduledAgentPaused(agent, paused)
      return
    }
    const action = paused ? 'pause' : 'resume'
    const result = await pairedScheduledAgentAction(editingTarget!, agent.id, action)
    showToast(
      result.ok
        ? {
            tone: 'neutral',
            title: paused
              ? appCopy.workspace.agentComposer.newAgentPanel.schedulePaused
              : appCopy.workspace.agentComposer.newAgentPanel.scheduleResumed,
            description: remoteScheduleActionWords(action, editingRemote.machineName),
          }
        : {
            tone: 'error',
            title: paused
              ? appCopy.workspace.agentComposer.newAgentPanel.notPaused
              : appCopy.workspace.agentComposer.newAgentPanel.notResumed,
            description: result.message,
          },
    )
  }

  // A ⌘⏎ launch went out: the box empties for the next task, keeping every
  // choice around it, and keeps the focus (a toast offers to open the chat).
  // Should the host say nothing started (a worktree that could not be made,
  // which says why itself), the prompt comes back, unless the person has
  // already typed the next one.
  //
  // A worktree NAME belongs to the chat it was typed for: the next one asking
  // for the same name would collide with it. The chip stays on, made up at
  // start, until the person names the next one.
  const keepOnNewChat = (started: void | Promise<boolean>, sentPrompt: string, sentImages: PromptImage[]) => {
    const sentFiles = files
    const sentWorktreeName = composer.worktreeName
    const setWorktreeName = composer.setWorktreeName
    setPrompt('')
    setImages([])
    setFiles([])
    if (sentWorktreeName) setWorktreeName('')
    window.requestAnimationFrame(() => promptRef.current?.focus())
    void Promise.resolve(started).then((ok) => {
      if (ok !== false) return
      setPrompt((current) => (current === '' ? sentPrompt : current))
      setImages((current) => (current.length === 0 ? sentImages : current))
      setFiles((current) => (current.length === 0 ? sentFiles : current))
      if (sentWorktreeName) setWorktreeName((current) => (current === '' ? sentWorktreeName : current))
    })
  }

  const chatHasMessage = (text: string) => !isChatLaunch || text.trim() !== '' || images.length > 0 || files.length > 0
  const launch = (text: string, options: { stay?: boolean } = {}) => {
    if (!canLaunch || !extensionReady) return
    // Staying applies to a chat or agent started now on this computer; a
    // scheduled agent, an extension and another machine's chat each close
    // the door as ⏎ does.
    const stay = options.stay === true && launchesInBackground && !extensionMode
    if (scheduled) {
      void schedule(text)
      return
    }
    // A chat opens on the message that starts it. With nothing to send, New
    // chat stays where it is rather than opening a chat with nothing in it.
    if (!chatHasMessage(text)) return
    const fresh = containerMenu?.fresh.selected ?? null
    // A container that failed to set up is said until the next start, of any chat.
    if (!remoteLaunching) setContainerSetup(null)
    if (fresh) {
      const confirm = buildLaunchConfirm(selection)
      const words = appCopy.workspace.agentComposer.containerMenu
      if (confirm.kind !== 'conversation') {
        showToast({
          tone: 'warn',
          title: words.onlyAChatRunsInAFreshContainer,
          description: words.pickAChatOrThisComputer,
        })
        return
      }
      if (!onLaunchRemote || remoteLaunching) return
      // The files, pictures and skills attached here are this computer's; the
      // container has a clone of the project and nothing else from this disk.
      if (files.length > 0 || images.length > 0 || confirm.skills?.length) {
        showToast({
          tone: 'warn',
          title: appCopy.workspace.agentComposer.newAgentPanel.thatChatCannotTravelYet,
          description: words.removeTheAttachedFilesPicturesAndSkills,
        })
        return
      }
      const folder = workspaceRoot && !projectless ? workspaceRoot : null
      setRemoteLaunching(true)
      // Said at once, so that the Enter is seen to have started it; the machine's own steps follow.
      const first = words.settingUpAFreshContainerOn(fresh.where)
      setContainerSetup({ steps: [first], failed: null })
      // Asked of this computer's own server, which asks the shell to make the
      // container, clone the project there and start the chat in it.
      onLaunchRemote({
        ...(launchOpenLayout ? { openLayout: launchOpenLayout } : {}),
        route: WINDOW_STUDIO_ROUTE,
        machineName: words.aFreshContainerOn(fresh.where),
        container: { place: fresh.place },
        // A failure comes with no steps of its own: the ones already shown stay above it.
        onContainerSetup: ({ steps, failed }) =>
          setContainerSetup((shown) => ({
            steps: steps.length > 0 ? steps : (shown?.steps ?? [first]),
            failed: failed ?? null,
          })),
        ...(folder !== null ? { folder } : { noProject: true as const }),
        remoteWorkspaceId: '',
        remoteWorkspaceName: folder !== null ? basename(folder) : fresh.where,
        remoteWorkspaceRoot: null,
        prompt: text.trim(),
        cli: confirm.cli,
        cliModel: confirm.model ?? null,
        permissionPreset: effectivePreset,
        ...(confirm.reasoning ? { effort: confirm.reasoning } : {}),
        ...(confirm.fast ? { fast: true as const } : {}),
        branch: null,
        remoteRepository: null,
      })
        .finally(() => setRemoteLaunching(false))
        .catch(() => {})
      return
    }
    // A shell beside another machine's chat is the host's to open, on that machine.
    if (remoteTarget && selection.kind !== 'terminal') {
      if (!remoteTarget.picked || !onLaunchRemote || remoteLaunching) return
      const confirm = buildLaunchConfirm(selection)
      if (confirm.kind !== 'conversation') return
      const picked = remoteTarget.picked
      const folder = isRemoteTypedFolder(picked) ? typedFolderSent : null
      // A project open there only through worktree chats is asked for by its
      // folder: its seat is one of those chats, and a chat started from it
      // would run in that chat's worktree, not in the project (its machine
      // knows its projects' folders as its own).
      const projectFolder =
        folder === null && picked.workspaceId && !picked.seatInFolder && remoteTarget.takesFolder
          ? picked.folderPath
          : null
      if (folder !== null && folderProblem) {
        showToast({
          tone: 'warn',
          title: appCopy.workspace.agentComposer.newAgentPanel.whichFolder,
          description: folderProblem,
        })
        return
      }
      // Pictures travel as bytes with the launch, and files are read off this
      // disk and sent up with the first message, which that machine keeps.
      // Skills are that machine's own, picked from its list: it installs and
      // runs them, and refuses them in words if it is too old to.
      setRemoteLaunching(true)
      const launchedOn = remoteTarget.target
      if (tabId) holdTabLaunch(workspaceId, tabId, tabDraft())
      if (folder !== null) lastTypedFolders.set(remoteTarget.target.route, folder)
      onLaunchRemote({
        ...(launchOpenLayout ? { openLayout: launchOpenLayout } : {}),
        route: remoteTarget.target.route,
        machineName: remoteTarget.target.name,
        ...(isRemoteNoProject(remoteTarget.picked) ? { noProject: true as const } : {}),
        ...(folder !== null ? { folder } : projectFolder !== null ? { folder: projectFolder } : {}),
        remoteWorkspaceId: remoteTarget.picked.workspaceId,
        remoteWorkspaceName: folder ?? remoteTarget.picked.name,
        remoteWorkspaceRoot: folder ?? (remoteTarget.picked.folderPath || null),
        prompt: text.trim(),
        cli: confirm.cli,
        cliModel: confirm.model ?? null,
        permissionPreset: effectivePreset,
        ...(confirm.reasoning ? { effort: confirm.reasoning } : {}),
        ...(confirm.fast ? { fast: true as const } : {}),
        // The seat's checkout is a worktree's, not the project's, when the project is named by its folder.
        branch: folder !== null || projectFolder !== null ? null : (remoteTarget.checkout?.branch ?? null),
        // A worktree cut for it from the default branch on origin, by its name.
        ...(confirm.worktree ? { worktree: { kind: 'new' as const, name: confirm.worktree.name.trim() } } : {}),
        remoteRepository: remoteTarget.picked.repository,
        ...(images.length > 0 ? { images: images.map(remoteImage) } : {}),
        ...(files.length > 0 ? { files } : {}),
        ...(confirm.skills?.length ? { skills: confirm.skills.map((skill) => skill.id) } : {}),
      })
        .finally(() => setRemoteLaunching(false))
        // The chat just started is one of that machine's chats now: its list
        // is read again, so that a New chat from that chat opens on its
        // project at once.
        .then(() => browseEnvironment(launchedOn))
        .then((browse) => rememberBrowse(browse, Date.now()))
        // The host reports its own failures as toasts; a throw past its catch
        // (an add-workspace fault) must not surface as an unhandled rejection.
        .catch(() => {})
      return
    }
    const confirm = buildLaunchConfirm(selection)
    // A chat agent in a WSL distribution is that distribution's own chat: its
    // BuildDog server starts it, in the folder picked, and this window opens it
    // by its address, as it does another machine's. Only a terminal agent runs
    // from this computer, through `wsl.exe`. Never a chat of this computer's
    // whose chat agent the runtime would refuse.
    if (hostChoosable && isWslHostId(hostId) && confirm.kind === 'conversation' && !extensionMode) {
      const machineName =
        hereEnvironments.find((entry) => environmentRouteOf(entry) === hostId)?.displayName ??
        executionHostLabel(hostId, 'win32')
      const refuse = (description: string) =>
        showToast({
          tone: 'warn',
          title: appCopy.workspace.agentComposer.newAgentPanel.chatNotStartedIn(machineName),
          description,
        })
      if (!onLaunchRemote) {
        refuse(appCopy.workspace.agentComposer.newAgentPanel.aChatThereStartsOnItsServer)
        return
      }
      if (remoteLaunching) return
      const folder = workspaceRoot && !projectless ? workspaceRoot : null
      setRemoteLaunching(true)
      onLaunchRemote({
        ...(launchOpenLayout ? { openLayout: launchOpenLayout } : {}),
        route: hostId,
        machineName,
        ...(folder !== null ? { folder } : { noProject: true as const }),
        remoteWorkspaceId: '',
        remoteWorkspaceName: folder !== null ? basename(folder) : machineName,
        remoteWorkspaceRoot: folder,
        prompt: text.trim(),
        cli: confirm.cli,
        cliModel: confirm.model ?? null,
        permissionPreset: effectivePreset,
        ...(confirm.reasoning ? { effort: confirm.reasoning } : {}),
        ...(confirm.fast ? { fast: true as const } : {}),
        branch: null,
        ...(confirm.worktree ? { worktree: { kind: 'new' as const, name: confirm.worktree.name.trim() } } : {}),
        remoteRepository: null,
        ...(images.length > 0 ? { images: images.map(remoteImage) } : {}),
        // Files on this computer, sent up with the first message and kept there.
        ...(files.length > 0 ? { files } : {}),
        // The distribution's own skills, picked from its list: it installs and runs them.
        ...(confirm.skills?.length ? { skills: confirm.skills.map((skill) => skill.id) } : {}),
      })
        .finally(() => setRemoteLaunching(false))
        .catch(() => {})
      return
    }
    // A chat sends the attached images as images with its first message. A
    // terminal agent is typed them as paths after the text, quoted only when
    // the path needs it — the terminal drop idiom.
    const imagePaths = images.map((image) => image.path)
    const asImages = confirm.kind === 'conversation' && imagePaths.length > 0
    // A path typed for an agent in a WSL distribution is spelled as Linux
    // sees this computer's drives (`C:\…` is `/mnt/c/…` there); a chat's
    // images are read here, so they keep this computer's spelling.
    const spell = (path: string) => (isWslHostId(hostId) && isWindowsPath(path) ? toWslPath(path) : path)
    const words = [text.trim(), ...(asImages ? [] : imagePaths.map((path) => quotePath(spell(path))))]
      .filter(Boolean)
      .join(' ')
    // A chat on this computer sends its files beside the words, as its first
    // message's `files`, and its bubble draws them as cards; anything else (a
    // terminal agent, a chat on a WSL distribution) is typed them after the
    // words on the same line, as a dropped path would be — a blank line could
    // end a terminal's prompt early.
    const filesBeside = confirm.kind === 'conversation' && filesAsCards
    const prompt = filesBeside ? words : typedFiles(words, spell)
    if (confirm.kind === 'conversation') {
      // The picker's CLI and model, mapped onto the conversation provider that
      // drives that CLI as a chat. The CLI's own default row asks for no model.
      const providerId = confirm.cli ? conversationProviderForCli(confirm.cli) : null
      if (!providerId) return
      confirm.provider = {
        providerId,
        modelId: confirm.model ?? CONVERSATION_DEFAULT_MODEL_ID,
        modelLabel: engineNames.modelLabel ?? engineNames.cliLabel,
      }
    }
    const started = onLaunch({
      ...confirm,
      prompt,
      ...(asImages ? { images: imagePaths } : {}),
      ...(filesBeside && files.length > 0 ? { files } : {}),
      ...(hostChoosable ? { hostId } : {}),
      ...(extensionMode
        ? { extension: { id: extensionName, ...(extensionFolder ? { folder: extensionFolder } : {}) } }
        : {}),
      ...(layoutTemplateOffered ? { layoutTemplateId: pickedLayoutTemplateId } : {}),
      ...(stay ? { stay: true as const } : {}),
    })
    if (stay) keepOnNewChat(started, text, images)
  }

  React.useEffect(() => {
    if (!canLaunch || (composer.noAgentCliInstalled && hereEnvironments.length <= 1)) return
    const id = requestAnimationFrame(() => promptRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [canLaunch, composer.noAgentCliInstalled, hereEnvironments.length])

  // ── The static New chat box ───────────────────────────────────────────────
  // The field takes over the box as it mounts (`adoptBootInput` below). An
  // Enter pressed in the box is held here, with the words it was pressed on,
  // and starts the chat as soon as the panel can and holds those words —
  // exactly what it would have done had the panel been there to take it.
  const bootLaunchPendingRef = React.useRef<string | null>(null)
  const bootLandingRef = React.useRef<DOMRect | null>(null)
  const adoptBootInput = React.useCallback(() => {
    bootLandingRef.current = bootComposerRect()
    const taken = claimBootComposer()
    if (taken?.enterPending) bootLaunchPendingRef.current = taken.text
    return taken
  }, [])
  React.useEffect(() => {
    const pending = bootLaunchPendingRef.current
    if (pending === null || pending !== prompt || !canLaunch || !extensionReady) return
    bootLaunchPendingRef.current = null
    launch(prompt)
  })
  // The box was drawn from a capture; if the composer it stood in for landed
  // anywhere else, the capture is out of date (a layout changed since), and
  // the next launch must not draw it again.
  React.useLayoutEffect(() => {
    const landed = bootLandingRef.current
    bootLandingRef.current = null
    const composerBox = rootRef.current?.querySelector('[data-new-chat-composer]')
    if (!landed || !composerBox) return
    const actual = composerBox.getBoundingClientRect()
    const off = Math.max(
      Math.abs(actual.left - landed.left),
      Math.abs(actual.top - landed.top),
      Math.abs(actual.width - landed.width),
    )
    if (off > 0.5) dropBootComposerSnapshot()
  }, [])

  const greetingSized = useSizeAttributes<HTMLDivElement>(GREETING_SIZES)
  const ideasSized = useSizeAttributes<HTMLDivElement>(IDEAS_SIZES)

  // Escape cancels from anywhere on the surface — the prompt is where focus
  // starts, but a person who has tabbed to a chip must not be trapped. The
  // `defaultPrevented` guard is the topmost-surface contract: an open popover or
  // the skill type-ahead handles its own Escape first, and only when nothing
  // did does this close.
  //
  // Not while painted over: the door host parks this surface when a door
  // opens, but a first-run auto-open can mount it UNDER a door that is already
  // up, inert. An Escape meant for that door must not close this on purpose
  // (and take its parked draft with it).
  //
  // Only an Escape pressed on this surface: the tab strip's "+" shares the
  // window with other panes, and an Escape in one of them is theirs. The door
  // covers the stage, so there an Escape with nothing focused is its too. An
  // Escape that drops an input method's candidates belongs to the input method.
  const rootRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeKey(event)) return
      const root = rootRef.current
      if (!root || root.closest('[inert], [aria-hidden="true"]')) return
      const target = event.target instanceof Node ? event.target : null
      const onSurface =
        (target !== null && root.contains(target)) ||
        (root.closest('[data-new-chat-door]') !== null &&
          (target === null || target === document.body || target === document.documentElement || target === document))
      if (!onSurface) return
      event.preventDefault()
      // Esc throws a recording away before it closes New chat. A held Esc
      // closes nothing: its first press already did what it does, and the
      // repeats after a recording was thrown away are not a second press.
      if (event.repeat || dictationRef.current?.discard()) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // When the chip that had focus goes away, focus goes on as `CHIP_FOCUS_SUCCESSION` says.
  useFocusSuccessor(rootRef, CHIP_FOCUS_SUCCESSION)

  const keybindingSettings = useWorkspaceStore((s) => s.appSettings.keybindings)
  const keyPlatform = platformKeybindingsFromApiPlatform(window.api.platform)
  const launchInBackgroundKeys = getEffectiveKeybindings(LAUNCH_IN_BACKGROUND_COMMAND, keybindingSettings)
  const withoutProjectKeys = getEffectiveKeybindings('chat.newWithoutProject', keybindingSettings)
  const dictateKeys = getEffectiveKeybindings(DICTATE_COMMAND, keybindingSettings)
  const machinePickerKeys = getEffectiveKeybindings(MACHINE_PICKER_COMMAND, keybindingSettings)
  const worktreeToggleKeys = getEffectiveKeybindings(WORKTREE_TOGGLE_COMMAND, keybindingSettings)
  const permissionMenuKeys = getEffectiveKeybindings(PERMISSION_MENU_COMMAND, keybindingSettings)
  // ⌘S sets the prompt aside, or on an empty box lists what was set aside —
  // the same stash the chat composer keeps (agentChat/promptStashPicker.tsx).
  // A picture comes back as a file of its own, saved again: the copy the
  // prompt was first given may be a temporary one that is gone by now.
  const stashPicker = usePromptStash({
    stashKeys: getEffectiveKeybindings(PROMPT_STASH_COMMAND, keybindingSettings),
    platform: keyPlatform,
    content: () => ({ text: prompt, files, images }),
    clear: () => {
      setPrompt('')
      setImages([])
      setFiles([])
      setAttachNote(null)
    },
    restore: async ({ prompt: stashed, images: stashedImages }) => {
      let restoredImages: PromptImage[]
      try {
        restoredImages = await Promise.all(
          stashedImages.map(async (image) => ({
            ...image,
            path: await filesApi.saveDroppedImage({ mediaType: image.mediaType, dataBase64: image.dataBase64 }),
          })),
        )
      } catch (error) {
        setAttachNote(
          error instanceof Error
            ? error.message
            : appCopy.workspace.agentComposer.newAgentPanel.couldNotBringThatPrompt,
        )
        return false
      }
      // New chat has no mention cards: a mentioned file comes back as its path.
      const mentioned = stashed.mentions.map((mention) => quotePath(mention.path)).join(' ')
      const words = [stashed.text, mentioned].filter(Boolean).join(' ')
      setPrompt((current) => [words, current].filter(Boolean).join('\n\n'))
      setFiles((current) => [...new Set([...stashed.files, ...current])])
      setImages((current) => [...restoredImages, ...current].slice(0, MAX_ATTACHMENTS_PER_TURN))
      promptRef.current?.focus()
      return true
    },
    acceptsImages: selection.kind !== 'terminal',
    empty: prompt.trim() === '' && images.length === 0 && files.length === 0,
  })
  const onPromptKeyDown = (event: ComposerKeyEvent) => {
    // A key in the real field is the person carrying on: an Enter held from
    // the static box no longer speaks for what the field now says.
    bootLaunchPendingRef.current = null
    // Tab takes the suggestion that is showing in the box, as the words the
    // person would have typed. At any other time Tab keeps its usual meaning.
    // Every other key is the person at the box: the suggestion goes at once,
    // and the quiet wait before the next one starts again.
    if (
      shownSuggestion &&
      event.key === 'Tab' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      fillPrompt(shownSuggestion.prompt)
      return
    }
    suggestion.interrupt()
    // The Enter that commits an input method's composition belongs to the
    // input method: it picks the characters, it does not send them half-typed.
    if (isImeKey(event)) return
    if (slashQuery !== null) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (slashRef.current?.moveSelection(event.key === 'ArrowDown' ? 1 : -1)) {
          event.preventDefault()
          return
        }
      } else if (event.key === 'Enter' && !event.shiftKey) {
        // Enter with nothing to pick is not a launch: the words after
        // `/schedule` are not the prompt.
        event.preventDefault()
        slashRef.current?.pickActive()
        return
      } else if (event.key === 'Escape') {
        event.preventDefault()
        setSlashDismissed(true)
        return
      }
    }
    if (mentionQuery !== null) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (mentionRef.current?.moveSelection(event.key === 'ArrowDown' ? 1 : -1)) {
          event.preventDefault()
          return
        }
      } else if (event.key === 'Enter' && !event.shiftKey) {
        if (mentionRef.current?.pickActive()) {
          event.preventDefault()
          return
        }
      } else if (event.key === 'Escape') {
        event.preventDefault()
        dismissMention()
        return
      }
    }
    if (stashPicker.handleKeyDown(event)) return
    // The strip's pickers from the keyboard (`chat.new.machinePicker.open`,
    // `chat.new.worktree.toggle`, rebindable), each only while its control is
    // shown. The permission menu's key is the window dispatcher's wherever a
    // workspace is open; with none open yet the field takes it here.
    if (keydownMatchesKeybindings(event, machinePickerKeys, keyPlatform)) {
      const trigger = rootRef.current?.querySelector<HTMLElement>('[data-machine-trigger]')
      if (trigger) {
        event.preventDefault()
        trigger.click()
        return
      }
    }
    if (worktreeOffered && keydownMatchesKeybindings(event, worktreeToggleKeys, keyPlatform)) {
      event.preventDefault()
      changeWorktree(composer.worktreeName === null ? '' : null)
      return
    }
    if (
      !event.nativeEvent.defaultPrevented &&
      permissionMenuOffered &&
      keydownMatchesKeybindings(event, permissionMenuKeys, keyPlatform)
    ) {
      event.preventDefault()
      openPermissionMenu()
      return
    }
    // ⌘⏎ (or whatever the Shortcuts tab bound it to) starts the chat and
    // stays here. Resolved in this handler rather than by the window's
    // dispatcher so the menus above and an input method keep the key first.
    // Disabled, it falls through to ⏎, which is what it did before.
    if (launchesInBackground && keydownMatchesKeybindings(event, launchInBackgroundKeys, keyPlatform)) {
      event.preventDefault()
      launchFromComposer('sendAndNew')
      return
    }
    // The window's dispatcher takes the dictation shortcut before the field
    // hears it wherever a workspace is open. With none open yet it does not,
    // and the field takes it here.
    if (dictationRef.current && keydownMatchesKeybindings(event, dictateKeys, keyPlatform)) {
      event.preventDefault()
      dictationRef.current.pressFromShortcut()
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      launchFromComposer('send')
    }
    // Escape is not handled here: the window listener above owns cancel, so it
    // works from every control on the surface rather than only this field.
  }

  // A plain shell runs nothing on its behalf: there is no prompt to give it and
  // no suggested task to start it with, so the box draws the shell's prompt
  // instead of a field (see the box below).
  const isTerminalLaunch = selection.kind === 'terminal'
  const terminalPromptRef = React.useRef<HTMLButtonElement>(null)
  // Picking Terminal hands focus to Open terminal, so the next Enter opens
  // the shell. The field it replaces held focus before; without this the key
  // landed on nothing and only the pointer could open one.
  React.useEffect(() => {
    if (!isTerminalLaunch) return
    const frame = window.requestAnimationFrame(() => terminalPromptRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [isTerminalLaunch])
  // The skills picker is where skills are offered; the inline `$`/`/`
  // type-ahead still works, it just no longer needs advertising.
  const placeholder = scheduled
    ? appCopy.workspace.agentComposer.newAgentPanel.whatEachRunShouldDo
    : extensionMode
      ? appCopy.workspace.agentComposer.newAgentPanel.describeTheExtension
      : selection.kind === 'general'
        ? appCopy.workspace.agentComposer.newAgentPanel.describeTheTaskItRuns
        : selection.kind === 'conversation'
          ? CHAT_COMPOSER_PLACEHOLDER
          : appCopy.workspace.agentComposer.newAgentPanel.describeTheTask
  // No agent CLI at all, or (for a chat agent) none with a chat runtime: the
  // same install route either way, because installing a CLI is the answer to
  // both.
  const terminalUnavailable = (composer.noAgentCliInstalled && hereEnvironments.length <= 1) || chatUnavailable
  // A drag holding files lights the box as where they will land; a plain shell
  // takes none.
  const { active: dropActive, handlers: dropHandlers } = useFileDropTarget({
    enabled: !isTerminalLaunch,
    accepts: dataTransferHasDroppableFiles,
    onDrop: dropFiles,
  })
  const boxHasContent = prompt.trim() !== '' || images.length > 0 || files.length > 0 || attachingCount > 0
  // The typed suggestions (typedSuggestion.ts) are for a box that is going to
  // start a task: not a plain shell, a schedule or an extension. They run only
  // while the box is empty and nothing is open over it, and they are drawn
  // over the field, never put in it, so nothing that reads the prompt sees one.
  const suggestionsOffered = !terminalUnavailable && !isTerminalLaunch && !scheduled && !extensionMode
  const suggestion = useTypedSuggestion(
    suggestionTitles,
    suggestionsOffered &&
      prompt === '' &&
      !boxHasContent &&
      !dictationBusy &&
      slashQuery === null &&
      mentionQuery === null &&
      !stashPicker.picker,
  )
  const shownSuggestion = suggestion.index !== null ? (suggestions[suggestion.index] ?? null) : null

  // The capture: this panel, untouched, in a window with no chats, is what
  // the next launch opens on. Taken after paint and again whenever the region
  // changes size; anything the person types or picks stops it, and the last
  // untouched capture stands.
  const bootCapturable =
    bootComposer &&
    mode === 'chat' &&
    // A suggestion half typed is not what the next launch opens on.
    !suggestion.running &&
    !editing &&
    prompt === '' &&
    images.length === 0 &&
    files.length === 0 &&
    attachingCount === 0 &&
    scopeFolder === null &&
    composer.skills.length === 0 &&
    composer.mcpServers.length === 0 &&
    hostId === LOCAL_HOST_ID &&
    !remoteTarget &&
    !isTerminalLaunch
  React.useEffect(() => {
    const door = rootRef.current?.closest<HTMLElement>('[data-new-chat-door]')
    if (!bootCapturable || !door) return
    let frame = 0
    const capture = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => captureBootComposerSnapshot(door, seed))
    }
    capture()
    // A chip that fills in late (a model label, a machine list) changes what
    // the panel looks like without a render of this component.
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(capture) : null
    resized?.observe(door)
    const changed = typeof MutationObserver === 'function' ? new MutationObserver(capture) : null
    changed?.observe(door, { subtree: true, childList: true, characterData: true, attributes: true })
    // A new theme, material or chat width is a new look; the capture carries
    // the look it was taken under, so it is taken again under the new one.
    changed?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-mode', 'data-window-material', 'data-chat-width', 'data-chat-contrast'],
    })
    return () => {
      cancelAnimationFrame(frame)
      resized?.disconnect()
      changed?.disconnect()
    }
  }, [bootCapturable, seed, placeholder, selection])

  // ── The "+" menu ──────────────────────────────────────────────────────────
  // How the launch starts. A conversation wherever the workspace can host one;
  // a terminal agent and a plain shell wherever this client runs terminals,
  // except for an extension (built in a chat, with its skill) and a scheduled
  // agent being edited (it stays one).
  const offeredKinds = React.useMemo(() => {
    const kinds = new Set<StartAs>()
    if (chatAvailable) kinds.add('conversation')
    if (!extensionMode && !editing && clientSupports('terminals')) {
      // Another machine runs chat agents and shells; a CLI in a terminal here
      // would need a record of that machine's chat on this computer.
      if (!joinsChat) kinds.add('general')
      kinds.add('terminal')
    }
    return kinds
  }, [chatAvailable, editing, extensionMode, joinsChat])
  // Everything handed to the "+" is held steady across renders: the menu is
  // memoized, and a fresh callback or object on each keystroke redrew it with
  // every letter typed.
  const setComposerSelection = composer.setSelection
  const startAs = React.useCallback(
    (kind: StartAs): void => {
      // A scheduled agent's runs are chats: a terminal needs someone at it, so
      // choosing one stops scheduling rather than lying about what would run.
      if (kind !== 'conversation' && mode === 'scheduled' && !editing) setMode('chat')
      const next: AgentComposerSelection = { kind } as AgentComposerSelection
      setComposerSelection(next)
      setLastNewChatAgent(next)
    },
    [editing, mode, setComposerSelection, setLastNewChatAgent],
  )
  const plusStartAs = React.useMemo(
    () => ({ kind: selection.kind, offered: offeredKinds, onStartAs: startAs }),
    [offeredKinds, selection.kind, startAs],
  )
  const attachFiles = React.useCallback(() => {
    fileInputRef.current?.click()
  }, [])
  // What the launch reads skills and MCP servers through: nothing for a plain shell.
  const skillsOffered = selection.kind !== 'terminal'
  const { skills: pickedSkills, mcpServers: pickedMcpServers } = composer
  const remotePickedRoute = remoteTarget?.picked ? remoteTarget.target.route : null
  const remotePickedWorkspace = remoteTarget?.picked?.workspaceId || null
  // A chat agent in a WSL distribution is that distribution's own chat, as
  // another machine's is: its skills and MCP servers are the distribution's,
  // read by its server for the folder picked, never this computer's.
  const wslSkillsRoute =
    hostChoosable && isWslHostId(hostId) && selection.kind === 'conversation' && !extensionMode ? hostId : null
  const wslSkillsFolder = wslSkillsRoute && workspaceRoot && !projectless ? workspaceRoot : null
  const wslMachineName = wslSkillsRoute
    ? (hereEnvironments.find((entry) => environmentRouteOf(entry) === wslSkillsRoute)?.displayName ??
      executionHostLabel(wslSkillsRoute, 'win32'))
    : null
  const remoteSkillsSource = React.useMemo<RemoteExtensionsPlace | null>(
    () =>
      remotePickedRoute && remotePickedWorkspace
        ? { route: remotePickedRoute, workspaceId: remotePickedWorkspace, machineName: remoteMachineName }
        : wslSkillsRoute
          ? {
              route: wslSkillsRoute,
              folder: wslSkillsFolder,
              ...(wslMachineName ? { machineName: wslMachineName } : {}),
            }
          : null,
    [remotePickedRoute, remotePickedWorkspace, remoteMachineName, wslSkillsRoute, wslSkillsFolder, wslMachineName],
  )
  // The project's knowledge base on the machine the chat will run on: its
  // chip shows it once set, and the "+" menu sets it there. Picking one here
  // is what the project's next chats are told (owner ruling 2026-12-03). A
  // folder typed for another machine counts once the typing pauses and that
  // machine has answered for it, as it does for the Worktree switch's memory.
  // Unlike the worktree, a knowledge base needs no repository, so a folder
  // that is not one has its knowledge base too; that machine resolves the
  // folder to its project.
  const typedFolderPaused = typedFolderKey !== null && typedFolderGit?.key === typedFolderKey ? typedFolderSent : null
  const knowledgeFolder = modelFolder || typedFolderPaused
  const knowledge = useKnowledgeBase(
    knowledgeFolder && !extensionMode ? { target: chatMachineTarget, folder: knowledgeFolder } : null,
    { eager: true },
  )
  // "+" ▸ Container, and the cube that takes the machine chip's place once a
  // container is picked (docs/design/container-chats.md). A container is a
  // machine: picking one is picking it as the machine, by its route.
  const hereHost =
    hostId !== LOCAL_HOST_ID ? hereEnvironments.find((entry) => environmentRouteOf(entry) === hostId) : null
  const containerMenu = useContainerMenu({
    api: containerOffered ? window.api : null,
    aimed: remoteTarget ? { target: remoteTarget.target, picked: remoteTarget.picked, folder: typedFolder } : null,
    home: hereHost
      ? { name: hereHost.displayName, machine: hereHost.machine }
      : {
          // Named as the machine chip names it, so the two never disagree.
          name:
            hereEnvironments.length > 1
              ? (hereEnvironments.find((entry) => environmentRouteOf(entry) === LOCAL_HOST_ID)?.displayName ??
                appCopy.workspace.agentComposer.machineScopePicker.thisDevice)
              : appCopy.workspace.agentComposer.machineScopePicker.thisDevice,
          machine: { kind: 'local' },
        },
    describe: (route) => {
      const listed = environments.find((entry) => environmentRouteOf(entry) === route)
      return listed ? { name: listed.displayName, machine: listed.machine } : null
    },
    onPick: (target) => pickRemoteMachine(target),
    // Back to where the chat was aimed before the container, as it was: the
    // machine and the folder picked there. On this computer that is the
    // project the door was already on, not a local copy of a project picked
    // in the container, so no project is carried back.
    onLeave: (back) => {
      if (!back) {
        pickRemoteMachine(null, null)
        return
      }
      if (!back.picked && back.folder) seededFolderRef.current = { route: back.target.route, folder: back.folder }
      pickRemoteMachine(
        back.target,
        activeIdentity,
        true,
        back.picked ? { picked: back.picked, ...(back.folder ? { folder: back.folder } : {}) } : null,
      )
    },
    freshPlace,
    onFresh: (place) => {
      freshPicked.current = true
      setFreshPlace(place)
    },
  })
  // ── The setups used last ─────────────────────────────────────────────────
  // What the picker opens on, for a chat started now. A schedule keeps no
  // reasoning, and a terminal agent is no chat, so neither is given any. Read
  // each time that the picker opens and held while it is open, so that a chat
  // that starts meanwhile moves nothing under the pointer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const setupsAtOpen = React.useMemo(() => storedRecentSetups(), [enginePopoverOpen])
  const setupsUsed = isChatLaunch && !scheduled ? setupsAtOpen : NO_SETUPS
  const optionsByUse = React.useMemo(() => cliOptionsByUse(pickerOptions, setupsUsed), [pickerOptions, setupsUsed])
  // A launch on another machine carries the preset alone, so a setup at a mode
  // of the CLI's own is not offered there.
  const carriesMode = !remoteTarget && !startsInDistribution && !containerMenu?.fresh.selected
  const recentRows =
    enginePopoverOpen && launchCli && setupsUsed.length > 0
      ? recentSetupRows({
          setups: setupsUsed,
          options: pickerOptions,
          accessOffered: (cli) => {
            const refused = conversationPermissionPresetRefusals(cli)
            const specs = pluginCatalogEntries.find((entry) => entry.id === cli)?.permissionModes
            return chatPermissionModeOptions(cli, specs).filter(
              (option) => !refused[option.value] && (carriesMode || !option.mode),
            )
          },
          effortOffered,
          current: {
            cli: launchCli,
            model: model ?? null,
            reasoning: reasoning ?? null,
            fast: composer.fastForSelection(selection, launchCli),
            preset: effectivePreset,
            mode: effectiveMode ?? null,
          },
        })
      : []
  const applyRecentSetup = (key: string) => {
    const setup = recentRows.find((row) => row.key === key)?.setup
    if (!setup) return
    composer.setEngineModel(selection, setup.cli, setup.model)
    composer.setEngineReasoning(selection, setup.cli, setup.reasoning)
    composer.setFast(setup.fast)
    setCliPermissionPreset(setup.cli, setup.preset, setup.mode)
  }
  const containerPicked = containerMenu?.selected || containerMenu?.fresh.selected ? containerMenu : null
  // The first pick, from Settings ▸ Machines, once that place has said it can
  // make one; never over a pick the person made here, nor another machine.
  const freshDefault = containerMenu?.fresh.places.find((each) => samePlace(each.place, newChatContainer)) ?? null
  React.useEffect(() => {
    if (freshPicked.current || !freshDefault || remoteTarget) return
    freshPicked.current = true
    setFreshPlace(freshDefault.place)
  }, [freshDefault, remoteTarget])

  // Dictation into the message box, as in a chat's composer
  // (panels/agentChat/dictation/). There is no chat yet, so the BuildDog that
  // is asked first is the one where the chat will be created, as it is picked
  // now (`newChatDictationTarget`), with the same fallback as a chat's
  // (`dictationReach.ts`). Its text goes into the window's New chat draft,
  // which keeps it should the door close while the recording is still being
  // turned into text.
  const distributionName =
    hereEnvironments.find((entry) => environmentRouteOf(entry) === hostId)?.displayName ??
    executionHostLabel(hostId, 'win32')
  const dictationTarget = newChatDictationTarget({
    freshContainer: Boolean(containerMenu?.fresh.selected),
    machine: remoteTarget?.target ?? null,
    distribution: startsInDistribution ? { route: hostId, name: distributionName } : null,
  })
  const dictationRoute = dictationTarget?.route ?? null
  const dictationMachineName = dictationTarget?.name ?? ''
  const dictationTransport =
    useEnvironmentConversationTransport(
      React.useMemo(
        () => (dictationRoute ? { route: dictationRoute, name: dictationMachineName } : null),
        [dictationRoute, dictationMachineName],
      ),
    ) ?? localConversationTransport
  const dictationHome = React.useMemo(
    (): DictationHome | null =>
      draftKey
        ? {
            key: `new-chat\u0000${draftKey}`,
            read: () => readNewChatDraft(draftKey)?.prompt ?? '',
            write: (text) => void writeNewChatDraft(draftKey, { prompt: text }),
          }
        : null,
    [draftKey],
  )
  const [dictationUnsupported] = React.useState(() => dictationUnsupportedReason())
  const dictation = useDictation({
    home: dictationHome,
    transport: dictationTransport,
    unsupported: dictationUnsupported,
    draft: prompt,
    setDraft: setPrompt,
    caret: () => promptCaret,
    composerFocused: () => {
      const active = document.activeElement
      return Boolean(active && rootRef.current?.contains(active) && active.closest('[data-composer-field]'))
    },
    placeCaret: (caret) => {
      pendingCaretRef.current = caret
    },
    // Read on the render that put the text in, so the prompt is the one with it.
    send: (action) => launch(prompt, action === 'sendAndNew' ? { stay: true } : {}),
  })
  // A plain shell has no prompt to dictate into.
  dictationRef.current = dictation.reach && !isTerminalLaunch ? dictation : null
  const dictationPhase = dictation.snapshot.phase
  React.useEffect(() => setDictationBusy(dictationPhase !== 'idle'), [dictationPhase])
  // The dictation shortcut, from the window's dispatcher or the palette.
  React.useEffect(
    () =>
      registerNewChatComposer({
        isFocused: () => Boolean(rootRef.current?.contains(document.activeElement)),
        isShown: () => {
          const root = rootRef.current
          if (!root || root.closest('[inert], [aria-hidden="true"]')) return false
          return root.checkVisibility?.({ visibilityProperty: true }) !== false
        },
        toggleDictation: () => dictationRef.current?.pressFromShortcut(),
        openPermissionMenu: () => openPermissionMenuRef.current(),
      }),
    [],
  )
  const dictateShortcutLabel = dictateKeys[0] ? renderKeybinding(dictateKeys[0], keyPlatform) : null
  // Enter, ⌘⏎ and the send: a press while dictation records, or while its
  // text is on the way, waits for the text and then starts the chat.
  const launchFromComposer = (action: 'send' | 'sendAndNew') => {
    if (dictationRef.current && !dictationRef.current.requestSend(action)) return
    launch(prompt, action === 'sendAndNew' ? { stay: true } : {})
  }
  const plusSkills = React.useMemo(
    () =>
      skillsOffered
        ? {
            workspaceRoot,
            // A chat stages skills itself rather than through the CLI's own
            // skill directory, so the workspace-wide inventory is its list.
            pluginId: commandCli,
            skills: pickedSkills,
            onSkillsChange: setSkills,
            mcpServers: pickedMcpServers,
            onMcpServersChange: setMcpServers,
            // A chat on a paired machine is offered that machine's skills and
            // servers. Its servers are its own to configure, so none is
            // added from here.
            ...(remoteSkillsSource ? { remote: remoteSkillsSource, mcpPickable: false } : {}),
          }
        : undefined,
    [
      commandCli,
      pickedMcpServers,
      pickedSkills,
      remoteSkillsSource,
      setMcpServers,
      setSkills,
      skillsOffered,
      workspaceRoot,
    ],
  )
  const scheduleShown = scheduleOffered || editing !== null
  const scheduleDisabled =
    selection.kind !== 'conversation' && !editing
      ? appCopy.workspace.agentComposer.newAgentPanel.onlyAConversationCanRunOnASchedule
      : null
  // The "+" menu's Schedule row and its pages: a time or a repeat picked there
  // makes the launch a scheduled agent on it, as the tag's own editor would.
  // A scheduled agent being edited stays one, so its pages offer no way out.
  const scheduleOption = React.useMemo<ScheduleMenuModel | undefined>(() => {
    if (!scheduleShown) return undefined
    const read = scheduled ? readPickedSchedule({ cron, once }, scheduleTimezone, Date.now()) : null
    return {
      target: 'chat',
      disabled: scheduleDisabled,
      current: read
        ? { words: read.ok ? read.words : read.message, once, cron: once === null ? cron : null, limitReset: false }
        : null,
      timezone: scheduleTimezone,
      onPick: (pick) => {
        if (pick.kind === 'once') setOnce(pick.at)
        else if (pick.kind === 'repeat') {
          setCron(pick.cron)
          setOnce(null)
        } else return
        setMode('scheduled')
      },
      ...(editing ? {} : { onClear: () => setMode('chat') }),
    }
  }, [cron, editing, once, scheduleDisabled, scheduleShown, scheduleTimezone, scheduled])

  // ── The context strip ─────────────────────────────────────────────────────
  // Where the launch runs: the machine, the project, the worktree and the
  // branch. It replaces the machine · project line that sat above the box and
  // the Worktree chip that sat on its row (owner ruling 2026-10-04).
  // The machines the dropdown offers: this computer's (where a launch creates
  // its workspace), and every other environment where a chat can go there.
  const farOffered = remoteSelectable && (!chatOnly || remoteSchedulable)
  const pickerEnvironments = orderEnvironmentsForPicking(
    environments.filter((entry) =>
      environmentOnThisComputer(entry)
        ? environmentRouteOf(entry) === LOCAL_HOST_ID || hereEnvironments.includes(entry)
        : farOffered,
    ),
  )
  const machinePickerShown = !editingRemote && !joinsChat && pickerEnvironments.length > 1
  // Why a machine cannot be picked now: one not answering, refusing this
  // computer or speaking another protocol says so (`environmentStatus`), and
  // a WSL distribution cannot open a folder inside another.
  const machineReason = (entry: EnvironmentEntry): string | null => {
    const route = environmentRouteOf(entry)
    if (isWslHostId(route)) {
      const refused = hostRefusesFolder(route, scopeFolder)
      if (refused) return refused
    }
    const status = environmentStatus(entry)
    return status.kind === 'offline' || status.kind === 'signed-out' || status.kind === 'incompatible'
      ? status.words
      : null
  }
  const pickedRoute = remoteTarget?.target.route ?? hostId
  // The branch the launch runs on: the remote project's as its machine read
  // it, else this checkout's. An SSH machine's folder is typed, not read.
  // An extension's folder is new, or the person's own: the project's branch
  // says nothing about it. A chat in a worktree of its own is on none of
  // these: every worktree is cut from the default branch on origin, freshly
  // fetched, wherever the checkout stands (owner ruling 2026-10-17), so there
  // is no branch to pick it from and none to name. Nor is a remote project
  // open there only through worktree chats: its checkout was read from one of
  // them, and the branch is that worktree's, not the project's.
  const stripBranch =
    extensionMode || (worktreeOffered && composer.worktreeName !== null)
      ? null
      : remoteTarget
        ? typingFolder || !remoteTarget.picked?.seatInFolder
          ? null
          : (remoteTarget.checkout?.branch ?? null)
        : branch
  // How the folder field walks a machine's disk: by that machine's own
  // Studio, whatever kind of machine it is, and not at all on one that lists
  // no folders.
  const folderBrowseOn = (target: EnvironmentTarget) =>
    machineFolderBrowseOf(browseOf(machineBrowses.get(target.route)), (path) => listEnvironmentFolders(target, path))
  const projectControl = extensionMode ? (
    <ExtensionFolderChip
      folder={extensionFolderShown}
      label={extensionFolderLabel}
      picked={extensionFolder !== null}
      onPick={() => void pickExtensionFolder()}
      onReset={() => setExtensionFolder(null)}
    />
  ) : editingRemote && editing && !remoteTarget ? (
    // A paired machine's schedule, before that machine has been reached: its
    // project by name, as the line will read once it is.
    <span
      data-project-line="true"
      className="inline-flex h-control-xs min-w-0 items-center gap-1.5 px-2 text-meta text-[color:var(--text-subtle)]"
    >
      <FolderIdentityIcon folderPath={null} className="icon-xs shrink-0" color={null} />
      <span className="min-w-0 truncate">
        {remoteProjectOfFolder([], editing.folderPath)?.name ?? appCopy.workspace.agentComposer.newAgentPanel.project}
      </span>
    </span>
  ) : inChatProject ? (
    // Beside another machine's chat: its project, as beside a chat here.
    inChatProject.name ? (
      <span
        data-project-line="true"
        className="inline-flex h-control-xs min-w-0 items-center gap-1.5 px-2 text-meta text-[color:var(--text-subtle)]"
      >
        <FolderIdentityIcon folderPath={null} className="icon-xs shrink-0" color={scopeProjectColor} />
        <span className="min-w-0 truncate">{inChatProject.name}</span>
      </span>
    ) : null
  ) : remoteTarget ? (
    <RemoteProjectPicker
      // One per machine, so that what was typed for a clone on one machine,
      // or a clone still running there, is not shown as another machine's.
      key={remoteTarget.target.route}
      target={remoteTarget}
      color={scopeProjectColor}
      typedFolder={typedFolder}
      browse={folderBrowseOn(remoteTarget.target)}
      // A scheduled agent's runs start in a project over there, by its scheduler.
      noProjectOffered={!scheduled && remoteTarget.reached}
      // As on the phone: only a connection that holds the owner's grant there
      // names any folder on its disk, so only it is offered a clone or a new
      // project, which its server would refuse anyone else.
      sources={
        remoteTarget.reached && folderBrowseOn(remoteTarget.target)?.fromHome
          ? machineSourcesOf(remoteTarget.target)
          : null
      }
      onPick={(project, folder) => chooseMachineFolder(remoteTarget.target, project, folder)}
    />
  ) : canChooseProject ? (
    <>
      <ProjectScopePicker
        label={projectLabel ?? appCopy.workspace.agentComposer.newAgentPanel.chooseAProject}
        // The branch has its own place on the strip.
        branch={null}
        options={projectOptions ?? []}
        selectedPath={workspaceRoot}
        onSelect={(path) => onSelectProject?.(path)}
        onStartWithoutProject={onStartWithoutProject}
        onBrowse={onBrowseProject ? () => onBrowseProject(hostId) : undefined}
        onClone={onCloneProject}
        // The hue, resolved here because only this component holds the
        // repository identity behind the folder; the identity map goes with it
        // so the rows IN the list wear their own colours too, read from the map
        // this panel already asked main for rather than a second round of the
        // same IPC.
        color={scopeProjectColor}
        unfiled={!workspaceRoot?.trim()}
        identities={localIdentities}
      />
      {/* Nothing chosen yet: the other answer, one click away beside the
        question, for a chat that is about no codebase at all. Once a
        project is chosen it moves into the chip's list. */}
      {onStartWithoutProject && !workspaceRoot?.trim() ? (
        <Tooltip
          content={
            withoutProjectKeys[0]
              ? appCopy.workspace.agentComposer.newAgentPanel.runsInAFolderOf(
                  renderKeybinding(withoutProjectKeys[0], keyPlatform),
                )
              : appCopy.workspace.agentComposer.newAgentPanel.runsInAFolderOf2
          }
          placement="top"
        >
          <LinkButton ink="quiet" className="shrink-0 px-1 text-meta" onClick={onStartWithoutProject}>
            {appCopy.workspace.agentComposer.newAgentPanel.orStartWithoutAProject}
          </LinkButton>
        </Tooltip>
      ) : null}
    </>
  ) : projectLabel ? (
    // The tab strip's "+": the project is a fact rather than a choice, so this
    // is a line and not a control — but it is the same line, and it wears the
    // same glyph in the same hue. Every state of the strip carries the colour,
    // or the colour stops being how you tell one project from another.
    <span
      data-project-line="true"
      className="inline-flex h-control-xs min-w-0 items-center gap-1.5 px-2 text-meta text-[color:var(--text-subtle)]"
    >
      <FolderIdentityIcon folderPath={workspaceRoot} className="icon-xs shrink-0" color={scopeProjectColor} />
      <span className="min-w-0 truncate">{projectLabel}</span>
    </span>
  ) : null
  // The layout the chat opens with, wherever it runs: a chat that another
  // machine, a fresh container or a WSL distribution starts is laid out here
  // as its view arrives. A scheduled agent keeps it for each run's chat.
  const layoutTemplateOffered = offersLayoutTemplates
  // A chat that another machine starts keeps the template's layout itself,
  // so that it opens on it on any desktop. So does a schedule.
  const launchOpenLayout = layoutTemplateOffered
    ? openLayoutOfTemplate(pickedLayoutTemplateId, savedLayoutTemplates)
    : null
  // The template that a schedule keeps. An edit that leaves the pick where it
  // stood leaves the schedule's own as it is (undefined), even one that this
  // desktop does not know. Conversation only is none.
  const scheduleLayoutTemplate: ScheduledAgentLayoutTemplate | null | undefined =
    !layoutTemplateOffered || (editing && pickedLayoutTemplateId === editedLayoutTemplateId)
      ? undefined
      : launchOpenLayout
        ? { id: pickedLayoutTemplateId, layout: launchOpenLayout }
        : null
  const scheduleLayoutTemplateMember =
    scheduleLayoutTemplate !== undefined ? { layoutTemplate: scheduleLayoutTemplate } : {}
  // The template picked, when it is not Conversation only: then its glyph is on the strip.
  const layoutTemplateShown =
    layoutTemplateById(pickedLayoutTemplateId, savedLayoutTemplates).id !== CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID
  // The one machine it can run on: a paired machine's schedule's, or the chat's.
  const fixedMachine = editingRemote
    ? { route: editingRemote.route, name: editingRemote.machineName }
    : (inChat?.target ?? null)
  const stripShown =
    (layoutTemplateOffered && layoutTemplateShown) ||
    machinePickerShown ||
    fixedMachine !== null ||
    projectControl !== null ||
    worktreeOffered ||
    Boolean(stripBranch) ||
    knowledgeBaseShown(knowledge) !== null

  // The second line of the send's tooltip, where the door can stay: the chord
  // as this platform spells it, for the person who starts several in a row.
  const launchInBackgroundLabel =
    launchesInBackground && !extensionMode && carriesMode && launchInBackgroundKeys[0]
      ? renderKeybinding(launchInBackgroundKeys[0], keyPlatform)
      : null
  const launchInBackgroundHint = launchInBackgroundLabel
    ? appCopy.workspace.agentComposer.newAgentPanel.startsItAndKeepsNew(launchInBackgroundLabel)
    : null
  const sendTip =
    selection.kind === 'terminal'
      ? appCopy.workspace.agentComposer.newAgentPanel.opensAShellInThis
      : extensionMode
        ? appCopy.workspace.agentComposer.newAgentPanel.makesTheExtensionAndStarts(
            extensionName,
            extensionFolder ? basename(extensionFolder) : null,
            engineNames.cliLabel,
          )
        : isChatLaunch
          ? appCopy.workspace.agentComposer.newAgentPanel.startsAsAChat(engineNames.cliLabel)
          : commandLine.status === 'ready'
            ? commandLine.preview.display
            : commandLine.status === 'error'
              ? commandLine.message
              : appCopy.workspace.agentComposer.newAgentPanel.readingThisAgentsLaunchCommand

  // A theme with a painting shows it behind the greeting (`.new-chat-ground` in
  // index.css). Where the pane holds something to read on its own ground
  // instead, such as the extension ideas or a schedule's runs, it stays plain.
  const greets = !extensionMode && !terminalUnavailable && !containerSetup && !editing

  return (
    <div
      ref={rootRef}
      className={`relative flex h-full min-h-0 flex-col overflow-auto bg-[color:var(--agent-surface)] ${
        greets ? 'new-chat-ground' : ''
      }`}
    >
      {showCloseButton ? (
        <div className="absolute right-3 top-3">
          <CloseIconButton onClick={onClose} aria-label={appCopy.workspace.agentComposer.newAgentPanel.cancel} />
        </div>
      ) : null}
      {/* The greeting, centred both ways in the space above the box (owner,
          2026-12-09). It gives way first when the pane is short, and nothing
          here overlaps the box. An extension asks its own question in the
          same place. */}
      <div
        ref={greetingSized}
        className="new-chat-greeting flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-6 pt-8"
      >
        {extensionMode ? (
          <>
            <ExtensionsGlyph className="new-chat-greeting-hound icon-lg shrink-0 text-[color:var(--text-strong)]" />
            <h1 className="new-chat-greeting-line mt-2.5 shrink-0 text-center text-title font-semibold tracking-[-0.01em] text-[color:var(--text-strong)]">
              {appCopy.workspace.agentComposer.newAgentPanel.whatShouldYourExtensionDo}
            </h1>
          </>
        ) : terminalUnavailable ? null : containerSetup ? (
          <ContainerSetupLines steps={containerSetup.steps} failed={containerSetup.failed} />
        ) : (
          <NewChatGreeting />
        )}
      </div>
      {/* The box sits at the foot of the pane, with the width, margins and
          spacing of an open chat's composer, so it stays where it is when the
          first message is sent and the chat opens around it. What goes with
          the box (its tray, the strip under it, the notes and the cards)
          moves with it. */}
      <div className="chat-column-gutter relative flex shrink-0 flex-col pb-4 pt-1 contain-inline-size">
        {terminalUnavailable ? (
          <EmptyState
            density="list"
            title={
              chatUnavailable
                ? appCopy.workspace.agentComposer.newAgentPanel.noAgentCLIOnThis
                : appCopy.workspace.agentComposer.newAgentPanel.noAgentCLIIsInstalled
            }
            body={
              chatUnavailable
                ? appCopy.workspace.agentComposer.newAgentPanel.installOneThatCanRun
                : appCopy.workspace.agentComposer.newAgentPanel.installOneToStartAn
            }
            action={<CliInstallCta />}
          />
        ) : null}
        {/* One tray behind the box, so a warning and an error share its one
            warning area rather than stacking: why the last run of the
            scheduled agent being edited did not start, until the person has
            seen it; a paused schedule's editor saying so while it is; and the
            stash ⌘S opened on an empty box. The notes about this chat sit
            here too: a folder across the Windows and WSL line, an image that
            could not be attached, and the extension's name. */}
        {!terminalUnavailable &&
        ((scheduled && (lastRunFailure || editing)) ||
          stashPicker.picker ||
          driveAdvisory ||
          attachNote ||
          (extensionMode && (extensionNote || extensionTargetState === 'extension'))) ? (
          <ComposerTray>
            {driveAdvisory ? (
              <ComposerTrayRow
                tone="warn"
                onDismiss={() => setClosedDriveHint(driveHintKey)}
                actions={
                  hostChoosable && stillOffered(driveAdvisory.fasterHost) ? (
                    <GhostButton size="xs" onClick={() => pickLocalHost(driveAdvisory.fasterHost)}>
                      {driveAdvisory.fasterLabel}
                    </GhostButton>
                  ) : undefined
                }
              >
                {driveAdvisory.message}
              </ComposerTrayRow>
            ) : null}
            {attachNote ? (
              <ComposerTrayRow tone="error" onDismiss={() => setAttachNote(null)}>
                {attachNote}
              </ComposerTrayRow>
            ) : null}
            {extensionMode && extensionNote ? (
              <ComposerTrayRow tone="error">{extensionNote}</ComposerTrayRow>
            ) : extensionMode && extensionTargetState === 'extension' ? (
              <ComposerTrayRow>
                {appCopy.workspace.agentComposer.newAgentPanel.alreadyExistsOnThisMachine(extensionName)}
              </ComposerTrayRow>
            ) : null}
            {scheduled && lastRunFailure ? (
              <ScheduleFailureRow failure={lastRunFailure} onDismiss={() => setLastRunFailure(null)} />
            ) : null}
            {scheduled && editing ? (
              <SchedulePausedRow
                pausedAt={editing.pausedAt}
                pausedAll={editingRemote ? editingRemote.pausedAll : scheduledPausedAll}
                now={Date.now()}
                onResume={() => void setEditingPaused(editing, false)}
              />
            ) : null}
            {stashPicker.picker}
          </ComposerTray>
        ) : null}
        <div
          // The box owns the visible border while the field inside it is the
          // tab stop, so the product's one focus ring lands on the box keyed to
          // the field's own focus (`FOCUS_RING_WITHIN_EDITOR_CLASS`) — not
          // an accent border swap on `focus-within`, which lit the box for the
          // row's buttons too and was a second focus idiom. Positioned, so it
          // paints over the strip tucked under its lower edge.
          className={`relative ${terminalUnavailable ? 'hidden' : ''} ${COMPOSER_SURFACE_CLASS} ${FOCUS_RING_WITHIN_EDITOR_CLASS} ${
            dropActive ? 'border-[color:var(--accent-primary)]' : 'border-[color:var(--border-default)]'
          }`}
          data-new-chat-composer="true"
          {...dropHandlers}
        >
          {dropActive ? <ComposerDropOverlay ground="app" /> : null}
          {slashQuery !== null ? (
            <ScheduleSlashPicker
              ref={slashRef}
              query={slashQuery}
              onPick={applySlashSchedule}
              onDismiss={() => setSlashDismissed(true)}
            />
          ) : null}
          {mentionQuery !== null && remoteSkillsSource ? (
            // A chat on another machine or in a WSL distribution is offered
            // that machine's skills, as its "+" offers them.
            <RemoteInlineSkillPicker
              ref={mentionRef}
              remote={remoteSkillsSource}
              query={mentionQuery}
              onPick={applySkillMention}
              onDismiss={dismissMention}
            />
          ) : mentionQuery !== null ? (
            <InlineSkillPicker
              ref={mentionRef}
              workspaceRoot={workspaceRoot}
              pluginId={commandCli}
              query={mentionQuery}
              onPick={applySkillMention}
              onMatchCountChange={(count) => {
                if (count === 0 && mentionQuery.length > 0) setMentionEmpty(true)
              }}
              onDismiss={dismissMention}
            />
          ) : null}

          {/* Staged images sit inside the box above the text so the prompt
              reads as one thing — the same strip the chat composer uses. */}
          <ComposerAttachmentStrip
            attachments={images}
            reading={attachingCount}
            onRemove={removeImage}
            files={files}
            onRemoveFile={removeFile}
            className="px-5 pt-4"
          />
          {/* What a schedule being edited already keeps, on the machine that
              runs it: named, and taken off with its cross. */}
          {keptFiles.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-2 px-5 pt-4">
              {keptFiles.map((file) => (
                <li key={`kept-${file.id}`}>
                  <AttachmentChip
                    glyph={<FileTypeGlyph name={file.name} tone="kind" className="icon-xs shrink-0" />}
                    label={file.name}
                    removeLabel={appCopy.panels.agentChat.composerFileChip.remove(file.name)}
                    onRemove={() => setKeptFiles((current) => current.filter((entry) => entry.id !== file.id))}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {isTerminalLaunch ? (
            // A plain shell takes no prompt, so the box is not a text field
            // turned off (owner ruling 2026-11-03): it draws the prompt the
            // shell will open on — the project, the mark, a caret. The send
            // beside it takes focus when Terminal is picked, so Enter opens
            // the shell from the keyboard as a click does from the pointer.
            <div
              aria-hidden="true"
              data-terminal-launch-prompt=""
              className="flex min-w-0 items-center gap-2 px-5 pb-2 pt-5 font-mono text-body"
            >
              {projectLabel ? (
                <span className="min-w-0 truncate text-[color:var(--text-muted)]">{projectLabel}</span>
              ) : null}
              <span className="shrink-0 text-[color:var(--accent-primary)]">$</span>
              <span className="terminal-launch-caret shrink-0" />
            </div>
          ) : (
            <div className="relative px-5 pb-1 pt-4">
              {/* Grows with its content from the three-row floor to a ceiling,
                then scrolls — a box that showed two lines of a six-line prompt
                was hiding what the person was about to send. The chat
                composer's field, drawing the prompt's markdown in place, with
                no box of its own: `COMPOSER_SURFACE_CLASS` around it draws the
                border, the ground and the ring. */}
              <ComposerField
                ref={promptRef}
                value={prompt}
                leavesDrop={dataTransferHasDroppableFiles}
                onPaste={(event, field) => {
                  // A paste is the person's own words: the suggestion goes at once.
                  suggestion.interrupt()
                  // A pasted screenshot only exists as a clipboard item; a text
                  // paste reports no image and falls through to the default —
                  // unless the text is only paths to images outside the project,
                  // which attach instead. A chat starting on another machine
                  // cannot open this one's project, so there every path attaches.
                  // A file copied in Finder or Explorer pastes as the file, and
                  // is taken as a drop of it would be. A paste of nothing that
                  // attaches is left to the default, as it always was; once one
                  // is taken, everything that came with it is taken as a drop's
                  // is — a path typed, a file with no path uploaded or said.
                  const pasted = sortFiles(filesFromDataTransfer(event.clipboardData), fileSorting)
                  if (pasted.images.length > 0 || pasted.files.length > 0) {
                    // A message copied from a chat brings its words with its
                    // picture: the field's own paste types them.
                    const words = event.clipboardData?.getData('text/plain') ?? ''
                    if (!pasteCarriesWordsWithPictures(pasted, words)) event.preventDefault()
                    takeFiles(pasted)
                    return
                  }
                  const text = event.clipboardData?.getData('text/plain') ?? ''
                  const paths = pastedImagePaths(text, !remoteTarget && workspaceRoot ? [workspaceRoot] : [])
                  if (!paths) return
                  event.preventDefault()
                  void attachPastedPaths(paths, text, field.selectionStart, field.selectionEnd)
                }}
                onChange={(value, caret) => {
                  setPrompt(value)
                  setPromptCaretAt({ value, caret })
                  setMentionEmpty(false)
                }}
                // The field's own text, not this render's `prompt`: a caret
                // moved straight after an edit arrives before the re-render.
                onSelectionChange={(caret) => setPromptCaretAt({ value: promptRef.current?.value ?? prompt, caret })}
                onKeyDown={onPromptKeyDown}
                // A suggestion stands where the placeholder does, so the
                // placeholder steps aside while the suggestions run.
                placeholder={suggestion.running ? '' : placeholder}
                adoptInput={bootComposer ? adoptBootInput : undefined}
                contentAttributes={{
                  'aria-label': appCopy.workspace.agentComposer.newAgentPanel.whatThisAgentShouldDo,
                  // Said once, as part of the field: a screen reader hears no
                  // suggestion being typed (the one drawn is hidden from it).
                  'aria-description': suggestionsOffered
                    ? appCopy.workspace.agentComposer.newAgentPanel.suggestionsAcceptWithTab
                    : undefined,
                  ...stashPicker.comboboxProps,
                }}
                className="max-h-[280px] min-h-[66px] w-full font-mono text-body"
              />
              {suggestion.text ? (
                // Grey, over the empty field and never in it: it takes no
                // pointer, so a click lands in the field and accepts nothing.
                <div
                  aria-hidden="true"
                  data-composer-suggestion=""
                  className="pointer-events-none absolute inset-x-5 top-4 whitespace-pre-wrap break-words font-mono text-body leading-5 text-[color:var(--text-disabled)]"
                >
                  {suggestion.text}
                  <span className="composer-suggestion-caret" />
                  <span className="ml-3 whitespace-nowrap font-sans text-meta">
                    {appCopy.workspace.agentComposer.newAgentPanel.tabToAccept}
                  </span>
                </div>
              ) : null}
            </div>
          )}

          {/* The controls, on the box's own ground with no rule above them:
              the "+", a tag for every choice that is not the default, the
              model, and the send. Each control is quiet — the box is the
              surface, and a standing edge on each drew a box in a box. */}
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-1.5">
            <HiddenFileInput ref={fileInputRef} onFiles={(files) => takeFiles(sortFiles(files, fileSorting))} />
            <LayoutTemplateChoiceContext.Provider value={layoutTemplateChoice}>
              <ComposerPlusMenu
                placement="bottom-start"
                startAs={plusStartAs}
                onAttach={isTerminalLaunch ? undefined : attachFiles}
                schedule={scheduleOption}
                skills={plusSkills}
                knowledge={knowledge}
                // "Add a server" goes to the Extensions page on its MCP servers
                // filter, where servers on this computer are added; a chat that
                // starts on another machine is not offered it.
                {...(modelMachineRoute ? {} : { onAddServer: addMcpServer })}
                container={containerMenu}
                layoutTemplates={layoutTemplateOffered}
              />
            </LayoutTemplateChoiceContext.Provider>

            {/* The tags: each choice the "+" made that is not the default. */}
            {scheduled ? (
              <ScheduleTag
                schedule={{ cron, once }}
                timezone={scheduleTimezone}
                onChange={(next) => {
                  setCron(next.cron)
                  setOnce(next.once)
                }}
                onRemove={editing ? undefined : () => setMode('chat')}
              />
            ) : null}
            {selection.kind !== 'conversation' ? (
              chatAvailable ? (
                <AttachmentChip
                  glyph={<StartAsGlyph kind={selection.kind} className="icon-xs shrink-0" />}
                  label={startAsLabel(selection.kind)}
                  removeLabel={appCopy.workspace.agentComposer.newAgentPanel.startAsAConversationInstead(
                    startAsLabel(selection.kind).toLowerCase(),
                  )}
                  onRemove={() => startAs('conversation')}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-sm bg-[color:var(--bg-selected)] px-2 py-0.5 text-meta font-medium text-[color:var(--text-strong)]">
                  <StartAsGlyph kind={selection.kind} className="icon-xs shrink-0" />
                  {startAsLabel(selection.kind)}
                </span>
              )
            ) : null}
            {/* An extension's folder is new, so there is nothing to fork: its
                name is a tag of its own, in the extension violet. It is a field
                the launch cannot start without. */}
            {/* Removing the Extension tag is leaving extension mode: the door is
                a plain New chat again, with the project it was on. */}
            {extensionMode ? (
              <AttachmentChip
                glyph={<ExtensionsGlyph className="icon-xs text-[color:var(--accent-primary)]" />}
                label={appCopy.workspace.agentComposer.newAgentPanel.extension}
                removeLabel={appCopy.workspace.agentComposer.newAgentPanel.startAPlainChatInstead}
                onRemove={() => setMode('chat')}
              />
            ) : null}
            {extensionMode ? (
              <ExtensionNameChip
                name={extensionName}
                onChange={setExtensionName}
                invalid={extensionNote !== null}
                fromFolder={extensionFolder !== null}
              />
            ) : null}
            {/* Every skill and MCP server picked is a tag; the "+" opens the
                picker for more. A terminal launches nothing that reads one. */}
            {skillsOffered ? (
              <>
                {composer.skills.map((skill) => (
                  <AttachmentChip
                    key={`skill-${skill.id}`}
                    glyph={<StarGlyph filled className="icon-xs text-[color:var(--accent-primary)]" />}
                    label={skill.name}
                    removeLabel={appCopy.workspace.agentComposer.newAgentPanel.removeSkill(skill.name)}
                    onRemove={() => composer.setSkills(composer.skills.filter((entry) => entry.id !== skill.id))}
                  />
                ))}
                {composer.mcpServers.map((server) => (
                  <AttachmentChip
                    key={`mcp-${server.id}`}
                    glyph={
                      <ExtensionIcon slug={mcpIconSlug(server.id)} name={server.name} icon={server.icon} size={13} />
                    }
                    label={server.name}
                    removeLabel={appCopy.workspace.agentComposer.newAgentPanel.removeMCPServer(server.name)}
                    onRemove={() =>
                      composer.setMcpServers(composer.mcpServers.filter((entry) => entry.id !== server.id))
                    }
                  />
                ))}
              </>
            ) : null}

            <span className="flex-1" />

            {/* Engine: the CLI's own mark, then the model. A plain shell runs
                no CLI, so it has none. */}
            {launchCli ? (
              <EnginePickerChip
                cli={launchCli}
                options={optionsByUse}
                recents={{ rows: recentRows, onSelect: applyRecentSetup }}
                model={model}
                reasoning={reasoning}
                open={enginePopoverOpen}
                onOpenChange={setEnginePopoverOpen}
                onSelectCli={(cli) => composer.setEngineCli(selection, cli)}
                onSelectModel={(cli, next) => composer.setEngineModel(selection, cli, next)}
                onSelectReasoning={(cli, next) => composer.setEngineReasoning(selection, cli, next)}
                effortOffered={effortOffered}
                {...(isChatLaunch && !scheduled
                  ? { fast: { on: composer.fastForSelection(selection, launchCli), onChange: composer.setFast } }
                  : {})}
                // Permissions live in the picker rather than on a chip beside
                // it (owner, 2026-09-05). A preset is a property of the runtime
                // the row names — each CLI spells bypass its own way — so it is
                // chosen where the runtime is, remembered once per CLI for all
                // of its models, and sits on the picker's one trailing row
                // beside the effort control.
                permissions={(cli) => (
                  <SpawnPermissionFooter
                    cli={cli}
                    fallback={permissionPreset}
                    launch={isChatLaunch ? 'chat' : 'terminal'}
                  />
                )}
              />
            ) : null}

            {/* Run now starts what is saved; only a scheduled agent that exists
                has anything saved to run. It runs a paused one too: asked for.
                Pause beside it keeps the schedule and stops its runs a while. */}
            {scheduled && editing ? (
              <>
                <Tooltip
                  content={
                    editing.pausedAt !== undefined
                      ? appCopy.workspace.agentComposer.newAgentPanel.missedRunsWonTBe
                      : appCopy.workspace.agentComposer.newAgentPanel.stopsFutureRunsARunning
                  }
                  placement="top"
                >
                  <GhostButton
                    size="xs"
                    data-schedule-editor-pause={editing.pausedAt !== undefined ? 'resume' : 'pause'}
                    onClick={() => void setEditingPaused(editing, editing.pausedAt === undefined)}
                  >
                    {editing.pausedAt !== undefined
                      ? appCopy.workspace.agentComposer.newAgentPanel.resume
                      : appCopy.workspace.agentComposer.newAgentPanel.pause}
                  </GhostButton>
                </Tooltip>
                <GhostButton size="xs" onClick={() => void runSavedNow()}>
                  {appCopy.workspace.agentComposer.newAgentPanel.runNow}
                </GhostButton>
              </>
            ) : null}

            {/* The microphone, where the BuildDog that the chat will be made
                on, or this window's own, turns speech into text. */}
            {dictationRef.current ? (
              <DictationButton dictation={dictationRef.current} shortcut={dictateShortcutLabel} />
            ) : null}

            {/* The send: a small round accent button with an up arrow (owner
                ruling 2026-10-04). A scheduled agent is made, not started, so
                its send says so in a word. The invocation rides the tooltip:
                the one moment someone asks "what am I about to run?". */}
            <Tooltip
              content={
                scheduled ? (
                  editing ? (
                    appCopy.workspace.agentComposer.newAgentPanel.saveThePromptScheduleAnd
                  ) : once !== null ? (
                    appCopy.workspace.agentComposer.newAgentPanel.startsAChatOnce(
                      engineNames.cliLabel,
                      sendTimeWords(once, Date.now()),
                    )
                  ) : (
                    appCopy.workspace.agentComposer.newAgentPanel.startsAChatOnEach(engineNames.cliLabel)
                  )
                ) : launchInBackgroundHint ? (
                  <>
                    <span className="block">{sendTip}</span>
                    <span className="block">{launchInBackgroundHint}</span>
                  </>
                ) : (
                  sendTip
                )
              }
              placement="top"
              multiline
            >
              {scheduled ? (
                <SendButton
                  size="sm"
                  onClick={() => launchFromComposer('send')}
                  disabled={!canLaunch}
                  busy={scheduleBusy}
                  // not-copy: a key name that assistive tech reads as a shortcut, not a word that is shown.
                  aria-keyshortcuts="Enter"
                  className="shrink-0 gap-1.5 pl-3 pr-2.5"
                >
                  {editing
                    ? appCopy.workspace.agentComposer.newAgentPanel.save
                    : appCopy.workspace.agentComposer.newAgentPanel.schedule}
                  <SendGlyph className="icon-sm" />
                </SendButton>
              ) : isTerminalLaunch ? (
                // Said in words: an arrow reads as "send this message", and a
                // shell has no message to send.
                <SendButton
                  ref={terminalPromptRef}
                  size="sm"
                  onClick={() => launch(prompt)}
                  disabled={!canLaunch}
                  aria-label={appCopy.workspace.agentComposer.newAgentPanel.openTerminal}
                  // not-copy: a key name that assistive tech reads as a shortcut, not a word that is shown.
                  aria-keyshortcuts="Enter"
                  className="shrink-0 gap-1.5 pl-3 pr-2.5"
                >
                  {appCopy.workspace.agentComposer.newAgentPanel.openTerminal}
                  <SendGlyph className="icon-sm" />
                </SendButton>
              ) : (
                <SendButton
                  size="sm"
                  onClick={() => launchFromComposer('send')}
                  disabled={!canLaunch || !extensionReady || !chatHasMessage(prompt) || remoteLaunching}
                  // A chat being started on another machine, or in its container, is under way.
                  busy={remoteLaunching}
                  // The static New chat box finds this button in its copy and
                  // shows it ready while its field holds words, as this one does.
                  data-composer-send=""
                  aria-label={appCopy.workspace.agentComposer.newAgentPanel.startAgent}
                  // not-copy: a key name that assistive tech reads as a shortcut, not a word that is shown.
                  aria-keyshortcuts="Enter"
                  className="w-control-sm shrink-0 px-0"
                >
                  <SendGlyph className="icon-sm" />
                </SendButton>
              )}
            </Tooltip>
          </div>
        </div>

        {/* The context strip, tucked under the box and one piece with it:
            rounded at the bottom only, inset from the box's sides, its top
            hidden under the box's lower edge (owner ruling 2026-10-04). */}
        {stripShown && !terminalUnavailable ? (
          <ComposerStrip>
            {/* One machine dropdown, this computer first (owner ruling
                2026-09-03 — no separate Local/Remote switch). Shown whenever
                there is another machine to pick. */}
            {fixedMachine ? (
              <FixedMachineLine
                machineName={fixedMachine.name}
                machine={
                  environments.find((entry) => environmentRouteOf(entry) === fixedMachine.route)?.machine ?? null
                }
              />
            ) : null}
            {/* A container picked is the machine: the cube stands in the
                machine chip's place, and opens where this chat runs. */}
            {containerPicked ? <ContainerChip model={containerPicked} /> : null}
            {machinePickerShown && !containerPicked ? (
              <MachineScopePicker
                // A new scheduled agent may run on another machine, by that
                // machine's scheduler; an extension is made on this computer.
                environments={pickerEnvironments}
                selectedRoute={pickedRoute}
                onSelect={(entry) => {
                  const route = environmentRouteOf(entry)
                  if (environmentOnThisComputer(entry)) {
                    // Any folder runs on the machine picked (owner ruling
                    // 2026-10-03): This PC opens a folder inside a
                    // distribution over its share, more slowly, and the hint
                    // under the strip says so.
                    pickRemoteMachine(null)
                    pickLocalHost(route as ExecutionHostId)
                  } else pickRemoteMachine({ route, name: entry.displayName })
                }}
                reasonOf={machineReason}
                availability={(entry) =>
                  environmentOnThisComputer(entry)
                    ? { state: 'none' }
                    : machineAvailabilityOf(
                        entry,
                        browseOf(machineBrowses.get(environmentRouteOf(entry))),
                        activeIdentity,
                      )
                }
                // With a project in hand, opening the list asks every other
                // machine what it holds — once, then again when the answer is
                // old or was "not answering" (a machine asleep at the first
                // open must be pickable once it wakes). Without a project
                // there is nothing to filter by, and the list is the plain one.
                onOpen={() => {
                  if (!activeIdentity) return
                  for (const entry of pickerEnvironments) {
                    if (environmentOnThisComputer(entry)) continue
                    const target = { route: environmentRouteOf(entry), name: entry.displayName }
                    if (machineBrowseStale(machineBrowses.get(target.route))) void browseMachine(target)
                  }
                }}
                projectName={activeIdentity?.name ?? null}
                // Another machine slides to the folders on it: its projects,
                // no project, and a field that takes a folder's full path.
                folders={(entry, close) => {
                  const target = { route: environmentRouteOf(entry), name: entry.displayName }
                  const answered = browseOf(machineBrowses.get(target.route))
                  const aimed = remoteTarget?.target.route === target.route ? remoteTarget : null
                  return (
                    <MachineFolders
                      machineName={nameMachine(entry.machine, entry.displayName)}
                      listing={answered && answered !== 'loading' ? remoteListingOf(answered, entry.displayName) : null}
                      pickedKey={aimed?.picked?.key ?? null}
                      typedFolder={aimed ? typedFolder : (lastTypedFolders.get(target.route) ?? '')}
                      noProjectOffered={!scheduled}
                      browse={folderBrowseOn(target)}
                      sourcesRoute={folderBrowseOn(target)?.fromHome ? target.route : null}
                      inHandFolder={
                        answered && answered !== 'loading'
                          ? (machineCopyOf(answered, activeIdentity)?.folderPath ?? null)
                          : null
                      }
                      onShow={() => {
                        if (machineBrowseStale(machineBrowses.get(target.route))) void browseMachine(target)
                      }}
                      onPick={(project, folder) => {
                        close()
                        chooseMachineFolder(target, project, folder)
                      }}
                    />
                  )
                }}
                folderPage={(entry, id, close) => {
                  const target = { route: environmentRouteOf(entry), name: entry.displayName }
                  const answered = browseOf(machineBrowses.get(target.route))
                  return machineSourcePage(
                    id,
                    target.route,
                    machineSourcesOf(target),
                    answered && answered !== 'loading' ? remoteListingOf(answered, entry.displayName) : null,
                    (path) => {
                      close()
                      chooseMachineFolder(target, REMOTE_TYPED_FOLDER, path)
                    },
                    close,
                  )
                }}
              />
            ) : null}
            {projectControl}
            {/* Worktree, off until turned on or named, else the branch the
                launch runs on. Set apart from the project by the strip's
                spacing alone, with no rule between. */}
            {worktreeOffered ? <WorktreeChip name={composer.worktreeName} onChange={changeWorktree} /> : null}
            {knowledge ? <KnowledgeBaseChip model={knowledge} /> : null}
            {layoutTemplateOffered ? (
              <LayoutTemplateChoiceContext.Provider value={layoutTemplateChoice}>
                <LayoutTemplateChip />
              </LayoutTemplateChoiceContext.Provider>
            ) : null}
            {stripBranch ? (
              // The one item on the strip that may shrink: it gives its front
              // away first, so the end of the name — the part that says what
              // the branch is for — is what stays.
              <span
                className="inline-flex h-control-xs min-w-0 flex-1 items-center gap-1.5 px-2 text-meta text-[color:var(--text-subtle)]"
                data-composer-branch={stripBranch}
              >
                <GitBranchGlyph className="icon-xs shrink-0" />
                <FrontTruncatedText text={stripBranch} className="font-mono" />
              </span>
            ) : null}
          </ComposerStrip>
        ) : null}

        {/* Extension mode's cards fill the box and start nothing: the words
            are the person's to change, and the chat needs a name first. */}
        {extensionMode && !terminalUnavailable ? (
          <section aria-label={appCopy.workspace.agentComposer.newAgentPanel.extensionIdeas} className="mt-6">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h2 className="m-0 text-meta font-medium text-[color:var(--text-subtle)]">
                {appCopy.workspace.agentComposer.newAgentPanel.startFromAnIdea}
              </h2>
              <LinkButton ink="quiet" onClick={() => setAllIdeas((current) => !current)}>
                {allIdeas
                  ? appCopy.workspace.agentComposer.newAgentPanel.showFewer
                  : appCopy.workspace.agentComposer.newAgentPanel.showAll(EXTENSION_IDEAS.length)}
              </LinkButton>
            </div>
            <div ref={ideasSized} className="grid grid-cols-1 gap-2 data-[columns=2]:grid-cols-2">
              {(allIdeas ? EXTENSION_IDEAS : EXTENSION_IDEAS.slice(0, EXTENSION_IDEAS_FIRST)).map((idea) => (
                <ExtensionIdeaCard key={idea.id} idea={idea} onPick={() => pickIdea(idea)} />
              ))}
            </div>
          </section>
        ) : null}
        {editing && scheduled && onOpenScheduledRun ? (
          <ScheduledRuns runs={scheduledRuns} onOpen={onOpenScheduledRun} />
        ) : null}
      </div>
    </div>
  )
}

// The greeting gives way as the space above the box runs short (see
// `.new-chat-greeting` in index.css): short at 8rem, and cramped at 4.5rem,
// which is what the hound and the line need at the line's larger size.
const GREETING_SIZES: SizeAttributes = {
  'data-short': ({ height }) => height <= 128,
  'data-cramped': ({ height }) => height <= 72,
}

// The extension ideas take two columns from 520px of the box's width.
const IDEAS_SIZES: SizeAttributes = { 'data-columns': ({ width }) => (width >= 520 ? '2' : '1') }

// An image staged on the prompt: the chat composer's attachment shape (so the
// shared strip renders it) plus the file path that stands in for it once the
// prompt becomes text.
type PromptImage = NewChatDraftImage

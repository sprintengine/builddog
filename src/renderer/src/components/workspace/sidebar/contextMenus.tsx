// The sidebar's right-click menus for a workspace row, a paired machine's chat
// row, and a folder header.

import { isSubagentRecord } from '../../../../../shared/agent-state'
import { useState, type ReactNode } from 'react'
import { type Workspace, type HighlightColor } from '../../../../../shared/workspace'
import { CheckIcon, FolderTypeIcon, resolveEnabledWorkspaceType } from '../../AppIcons'
import type { WorkspaceTypeRowAction, WorkspaceTypeSidebarWorkspace } from '../../../modules/renderer-host'
import { type SnoozeAction, isSnoozedWorkspace, canSnoozeWorkspace } from '../../../utils/workspaceSnooze'
import { newChatProjectTarget, type FolderGroup } from './folderGroups'
import { isSettledWorkspace, normalizeAutoSettleAfterDays } from '../../../utils/workspaceSettle'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import {
  ContextMenu,
  MenuItem,
  DescribedMenuItem,
  MenuDivider,
  StarGlyph,
  MenuSwatchRow,
  ProjectColorSwatchRow,
  SwitchGlyph,
  InboxSearchInput,
  SlidingMenu,
  SlidingMenuRow,
  type SlidingMenuPage,
} from '../../ui'
import { type ProjectColorSetting, type ProjectColor } from '../../../utils/projectColor'
import { isProjectlessChatsRoot } from '../../../../../shared/projectless-chats'
import { LOCAL_HOST_ID } from '../../../../../shared/execution-host'
import { isMachinePath } from '../../../../../shared/machine-paths'
import { clientPlatform, clientSupports } from '../../../clientCapabilities'
import { getEffectiveKeybindingLabel, platformKeybindingsFromApiPlatform } from '../../../commands/effectiveKeybindings'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import { SNOOZE_PAGE, snoozePage } from './snoozePages'
import { chatMenuTooltips as tips, type ChatMenuPlace } from './chatMenuTooltips'
import type { MeshConversationManage } from '../../../../../shared/tailnet-mesh'
import type { ChatTransferMachine } from '../otherMachines/chatTransfers'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'
import { MachineGlyph } from '../../ui/MachineMark'
import { copy as appCopy } from '../../../../../shared/copy'

// The module bag is the chat's view's (`windowChatViews.ts`), read when the
// menu is built.
function sidebarWorkspaceOf(workspace: Workspace): WorkspaceTypeSidebarWorkspace {
  return {
    id: workspace.id,
    name: workspace.name,
    mode: workspace.mode,
    moduleState: chatViewOfWorkspace(useWorkspaceStore.getState(), workspace.id)?.moduleState,
  }
}

export function workspaceTypeRowActions(
  workspace: Workspace,
  moduleOverrides: Parameters<typeof resolveEnabledWorkspaceType>[1],
): WorkspaceTypeRowAction[] {
  const type = resolveEnabledWorkspaceType(workspace.mode, moduleOverrides)
  const row = sidebarWorkspaceOf(workspace)
  return (type?.rowActions ?? []).filter((action) => action.isVisible?.(row) !== false)
}

/**
 * A chat's Auto compact switch as its menu draws it: on or off, whether the
 * chat is Claude's (the only one it works on yet), and whether that is the
 * app-wide default's word because the chat left it unset (absent where its
 * machine does not say).
 */
type AutoCompactSwitch = { on: boolean; claude: boolean; byDefault?: boolean }

/**
 * A chat row's Auto compact switch: on by its own choice, or by the app-wide
 * default where it left that unset; and whether its chat is Claude's, the one
 * it works on yet. Null for a row with no chat in it. (Another machine's
 * switch is that machine's: `RemoteConversation.autoCompact`.)
 */
export function autoCompactSwitchOf(workspace: Workspace, enabledByDefault: boolean): AutoCompactSwitch | null {
  const chats = Object.values(workspace.agents ?? {}).filter(
    (agent) => agent.runtimeKind === 'conversation' && agent.conversation && !isSubagentRecord(agent),
  )
  if (chats.length === 0) return null
  const own = workspace.autoCompactEnabled ?? null
  return {
    on: own ?? enabledByDefault,
    byDefault: own === null,
    claude: chats.some((agent) => cliForConversationProvider(agent.conversation!.providerId) === 'claude-code'),
  }
}

/**
 * Whether a chat here can be named again by a model: one with a conversation
 * in it to title from.
 */
export function canRegenerateTitleOf(workspace: Workspace): boolean {
  return Object.values(workspace.agents ?? {}).some(
    (agent) => agent.runtimeKind === 'conversation' && agent.conversation && !isSubagentRecord(agent),
  )
}

/** The same for another machine's chat: that machine names it, so it has to take the ask and be reachable. */
export function canRegenerateRemoteTitle(chat: Pick<RemoteConversation, 'manage' | 'lastKnown' | 'agents'>): boolean {
  return chat.manage.regenerateTitle === true && !chat.lastKnown && chat.agents.length > 0
}

/** What the rest-and-marks half of a chat's menu dispatches, on a row here or a paired machine's. */
type ChatMarkAction =
  | 'toggle-star'
  | 'toggle-settle'
  | 'toggle-auto-settle'
  // `snooze:<presetId>`, or `snooze:<time>` for one the person picked: a new
  // wake time is a row in the preset table, not a new member of this union.
  | SnoozeAction
  | 'wake'
  | 'clear-color'

/** A change to a chat's marks or sleep, as opposed to its rest: what a paired machine's `chat-lifecycle` takes. */
export type ChatMarkChange = Exclude<ChatMarkAction, 'toggle-settle'>

/**
 * A chat menu's row: `DescribedMenuItem`, whose `tooltip` is required, so no
 * item of a chat's menu can be added without saying what it does
 * (`chatMenuTooltips`).
 */
const ChatMenuItem = DescribedMenuItem

// The pages of a chat's menu (one sliding menu, owner ruling 2026-12-03): a
// row whose choice leads to another choice slides to a page of its own.
const MOVE_PAGE = 'move'
const MACHINE_PAGE = 'machine'

/** From this many projects up, the Move to project page has a field to find one. */
const MOVE_PROJECT_SEARCH_FROM = 6

/** A project a chat may move to, on the machine that keeps the chat. */
export type ChatMoveProject = {
  /** Its folder on that machine, which the move is asked with. */
  folder: string
  name: string
  color: ProjectColor | null
}

/** Move to project, as a chat's menu offers it. */
export type ChatMoveOffer = {
  /** The projects of the chat's machine, its own among them. */
  projects: readonly ChatMoveProject[]
  /** The folder of the project the chat is in now, checked on the page; null when it is in none of them. */
  current: string | null
  /** Why the chat cannot move, in a word beside the row and a sentence on hover; null when it can. */
  unavailable: { hint: string; why: string } | null
}

/**
 * Why a chat of this computer cannot be moved to another project, as its
 * machine would refuse it (conversation-move.ts), or null when it can be: a
 * chat in a worktree (the pool keeps it where it is), or one that runs on an
 * SSH machine or in a WSL distribution.
 */
export function localChatMoveUnavailable(workspace: Workspace): { hint: string; why: string } | null {
  const words = appCopy.workspace.sidebar.contextMenus
  if (
    workspace.worktree ||
    Object.values(workspace.agents ?? {}).some((agent) => agent?.execution?.mode === 'worktree')
  )
    return { hint: words.inAWorktree, why: tips.moveInWorktree() }
  // The move's own refusal (conversation-move.ts) reads where this chat's terminals run.
  const terminalsElsewhere = Boolean(workspace.hostId) && workspace.hostId !== LOCAL_HOST_ID // chat-locality-allow: as the move refuses it
  if (terminalsElsewhere || isMachinePath(workspace.folderPath ?? ''))
    return { hint: words.elsewhere, why: tips.moveElsewhere() }
  return null
}

/**
 * The Move to project page: the projects of the chat's machine, the one it is
 * in checked, and a field to find one where there are many. Choosing another
 * moves the chat and closes the menu; choosing its own closes it.
 */
function MoveToProjectPage({
  offer,
  onMove,
  onClose,
}: {
  offer: ChatMoveOffer
  onMove: (folder: string) => void
  onClose: () => void
}) {
  const words = appCopy.workspace.sidebar.contextMenus
  const [query, setQuery] = useState('')
  const asked = query.trim().toLowerCase()
  const shown = asked ? offer.projects.filter((project) => project.name.toLowerCase().includes(asked)) : offer.projects
  return (
    <>
      {offer.projects.length >= MOVE_PROJECT_SEARCH_FROM ? (
        <div className="flex px-1 pb-1">
          <InboxSearchInput
            value={query}
            onChange={setQuery}
            ariaLabel={words.findAProject}
            placeholder={words.findAProject}
            slidingMenuAutofocus
          />
        </div>
      ) : null}
      <div className="max-h-[280px] overflow-y-auto">
        {shown.map((project) => {
          const current = project.folder === offer.current
          return (
            <ChatMenuItem
              key={project.folder}
              checked={current}
              selection="one-of"
              icon={<FolderTypeIcon className="icon-sm shrink-0" color={project.color} />}
              trailing={
                current ? <CheckIcon className="icon-xs shrink-0 text-[color:var(--accent-primary)]" /> : undefined
              }
              tooltip={current ? tips.movedAlready() : tips.moveTo(project.name)}
              onClick={() => (current ? onClose() : onMove(project.folder))}
            >
              {project.name}
            </ChatMenuItem>
          )
        })}
        {shown.length === 0 ? (
          <div className="px-2 py-1.5 text-meta text-[color:var(--text-subtle)]">{words.noProjectMatches}</div>
        ) : null}
      </div>
    </>
  )
}

/**
 * A chat's rest and its marks, the half of its menu below the divider: Star,
 * then whatever the row adds (`between`), Settle, Snooze, Auto-settle and the
 * highlight swatches. One component for a row here and a paired machine's,
 * so the two menus cannot drift apart.
 */
function ChatRestAndMarkItems({
  where,
  keysOf,
  starred,
  color,
  settle,
  working,
  snooze,
  autoSettle,
  autoCompact = null,
  between = null,
  onSelect,
  onPickColor,
}: {
  /** Whose the chat is, which its items' tooltips say (`ChatMenuPlace`). */
  where: ChatMenuPlace
  /** The key that runs a command on this chat now, for the item that does the same. */
  keysOf: (commandId: string) => string | undefined
  starred: boolean
  color: HighlightColor | null
  /** Settle, Un-settle, or neither where the chat's rest cannot be asked for. */
  settle: 'settle' | 'unsettle' | null
  /** An agent in the chat is still working, so Settle and Snooze wait. */
  working: boolean
  /**
   * Wake now on a sleeping chat; the Snooze presets where it may sleep,
   * disabled while it may not yet; null for neither.
   */
  snooze: 'wake' | { disabled: boolean } | null
  /** The Auto-settle switch's state; null leaves it off the menu. */
  autoSettle: boolean | null
  /**
   * The Auto compact switch: whether it is on for this chat (its own choice,
   * or the app-wide default), and whether the chat is Claude's, the only one
   * it works on yet. Null leaves it off the menu: a row with no chat in it,
   * or a paired machine's chat where that machine does not take the switch
   * from here.
   */
  autoCompact?: AutoCompactSwitch | null
  between?: ReactNode
  onSelect: (action: ChatMarkAction | 'toggle-auto-compact') => void
  onPickColor: (color: HighlightColor) => void
}) {
  // The quiet days a chat here settles after (Settings ▸ Settled chats).
  const autoSettleDays = useWorkspaceStore((s) => s.appSettings.autoSettleAfterDays)
  return (
    <>
      <ChatMenuItem
        checked={starred}
        tooltip={tips.star(starred, where)}
        onClick={() => onSelect('toggle-star')}
        shortcut={keysOf('chat.star')}
        icon={
          <StarGlyph
            filled={starred}
            stroked
            className={`icon-sm shrink-0 ${starred ? 'text-[color:var(--tone-warn)]' : 'text-[color:var(--text-disabled)]'}`}
          />
        }
      >
        {starred ? appCopy.workspace.sidebar.contextMenus.unstar : appCopy.workspace.sidebar.contextMenus.star}
      </ChatMenuItem>
      {between}
      {/* Rest by hand (settled-chats, 2026-09-07). Un-settle also holds the
          row out of the sweep until it sees new activity. Settling ends the
          chat's agents, and their work with them: it waits until they finish. */}
      {settle === 'unsettle' ? (
        <ChatMenuItem
          tooltip={tips.unsettle()}
          onClick={() => onSelect('toggle-settle')}
          shortcut={keysOf('chat.settle')}
        >
          {appCopy.workspace.sidebar.contextMenus.unSettle}
        </ChatMenuItem>
      ) : settle === 'settle' ? (
        <ChatMenuItem
          disabled={working}
          hint={working ? appCopy.workspace.sidebar.contextMenus.working : undefined}
          shortcut={working ? undefined : keysOf('chat.settle')}
          tooltip={tips.settle(working)}
          onClick={() => onSelect('toggle-settle')}
        >
          {appCopy.workspace.sidebar.contextMenus.settle}
        </ChatMenuItem>
      ) : null}
      {/* Sleep by hand (snooze, 2026-09-10), beneath Settle because it is the
          softer of the two: Settle says the work is done, Snooze says only
          "not now". Resolved against the clock at OPEN time so the wake times
          on the rows are the ones the click will actually land on.

          Hidden entirely — rather than disabled — where the chat has nowhere
          to sleep (a settled row): a permanently dead entry is worse than no
          entry. Disabled, not hidden, when the agent is working: that one is
          temporary and the reason is worth showing. */}
      {snooze === 'wake' ? (
        <ChatMenuItem tooltip={tips.wake()} onClick={() => onSelect('wake')}>
          {appCopy.workspace.sidebar.contextMenus.wakeNow}
        </ChatMenuItem>
      ) : snooze ? (
        // Its wake times are a page of the menu (one sliding menu, owner ruling
        // 2026-12-03): a flyout opening sideways has nowhere to go at phone
        // width, and read as a second menu beside the first.
        <SlidingMenuRow
          to={SNOOZE_PAGE}
          disabled={snooze.disabled || working}
          hint={working ? appCopy.workspace.sidebar.contextMenus.working : undefined}
          tooltip={tips.snooze(working)}
        >
          {appCopy.workspace.sidebar.contextMenus.snooze}
        </SlidingMenuRow>
      ) : null}
      {/* Whether this chat settles by itself: after its quiet days, or when
          its pull requests land. Off unless switched on here. A standing
          setting, so a switch row that stays open to show it flip, like Star. */}
      {autoSettle !== null ? (
        <ChatMenuItem
          checked={autoSettle}
          trailing={<SwitchGlyph checked={autoSettle} />}
          tooltip={tips.autoSettle(where.kind === 'local' ? normalizeAutoSettleAfterDays(autoSettleDays) : undefined)}
          onClick={() => onSelect('toggle-auto-settle')}
        >
          {appCopy.workspace.sidebar.contextMenus.autoSettle}
        </ChatMenuItem>
      ) : null}
      {/* Whether Studio compacts the chat by itself before its prompt cache
          expires. Beside Auto-settle, as the other standing rule about what
          happens to an idle chat, and a switch the same way. Off, and said
          why, for a chat that is not Claude's. A chat left to the default
          says so beside the switch, so the switch is not read as its own. */}
      {autoCompact ? (
        <ChatMenuItem
          checked={autoCompact.claude && autoCompact.on}
          disabled={!autoCompact.claude}
          hint={autoCompact.claude ? undefined : appCopy.workspace.sidebar.contextMenus.claudeOnly}
          trailing={<SwitchGlyph checked={autoCompact.claude && autoCompact.on} />}
          tooltip={tips.autoCompact(autoCompact.claude, autoCompact.byDefault === true)}
          onClick={() => onSelect('toggle-auto-compact')}
        >
          {appCopy.workspace.sidebar.contextMenus.autoCompact}
          {autoCompact.claude && autoCompact.byDefault ? (
            <span className="text-[color:var(--text-subtle)]"> {appCopy.workspace.sidebar.contextMenus.byDefault}</span>
          ) : null}
        </ChatMenuItem>
      ) : null}
      <MenuSwatchRow
        label={appCopy.workspace.sidebar.contextMenus.highlightColor}
        value={color}
        onPick={onPickColor}
        onClear={() => onSelect('clear-color')}
        swatchTooltip={(swatch) => tips.highlight(swatch, where)}
      />
    </>
  )
}

export type EnvironmentChatMenuAction =
  | 'open'
  | 'mark-unread'
  | 'copy-link'
  | 'move-to-new-window'
  | 'move-to-main-window'
  | ChatMarkAction
  | 'rename'
  | 'toggle-auto-compact'
  | 'stop-watching'
  | 'new-chat'
  | 'regenerate-title'
  // ── This computer's chat, as the window holds it ──
  | 'reveal'
  | 'toggle-schedule-pause'
  | 'delete-settled'
  | `type-action:${string}`

/**
 * What a chat of this computer's menu adds, from the window's record of it:
 * its folder on this disk (Reveal, New chat in its project), the schedule
 * that started it, its workspace type's own actions, and Delete once it is
 * settled.
 */
type LocalChatMenuExtras = {
  /** The window's record of the chat, as its row draws it (`localChatRows`). */
  workspace: Workspace
  moduleOverrides: Parameters<typeof resolveEnabledWorkspaceType>[1]
  /** The schedule here that started the chat, and whether it is paused; null for every other chat. */
  schedule: { paused: boolean } | null
  /** The window can delete settled chats (a confirm dialog and the delete are there). */
  canDelete: boolean
}

// A chat's menu, by its address, on any machine: this computer's (`local`), a
// paired desktop's, an SSH machine's, a WSL distribution's. Each item asks
// the Studio that keeps the chat. Generic menu chrome (surface, clamped
// positioning, items, dividers, swatch row, dismissal, focus handling) lives
// in the ui/ContextMenu primitive; only the chat's actions are here.
//
// This computer's chat adds what the window holds of it (`LocalChatMenuExtras`).
// Another machine's: its rest
// (`conversation-lifecycle`), its marks and sleep (`chat-lifecycle`) and its read
// state (`chat-lifecycle`) are offered where the machine takes them; an
// older machine's chat offers what it can, as a local menu hides what does
// not apply. Reveal folder is shown off, saying why: the folder is on the
// other machine's disk. Rename is offered where the machine keeps the name
// (`chat-lifecycle`), and New chat in project where this pairing may start a
// chat there, opening New chat on that machine and project. Left out because
// they are about a workspace here, which this row does not have until it is
// opened: the workspace type's own actions, and Close workspace.
export function EnvironmentChatContextMenu({
  x,
  y,
  title,
  machineName,
  inFront = false,
  canSettle,
  marks,
  manage,
  canRegenerateTitle = false,
  autoCompact = null,
  watchedPullRequestNumber = null,
  canNewChat = false,
  canMarkUnread,
  isDetachedWindow,
  chatLink,
  starred,
  color,
  snoozedUntil,
  autoSettle,
  now,
  working,
  local = null,
  move = null,
  onMove,
  transfer = null,
  onTransfer,
  onClose,
  onSelect,
  onPickColor,
}: {
  x: number
  y: number
  title: string
  machineName: string
  /** The chat on screen, which the shortcuts act on: its items show their keys. */
  inFront?: boolean
  /** A chat of this computer's: what the window holds of it. */
  local?: LocalChatMenuExtras | null
  /** The machine keeps its chats' rest, so it can be asked to settle this one. */
  canSettle: boolean
  /** The machine takes the row menu's Star, Highlight color, Snooze and Auto-settle (`chat-lifecycle`). */
  marks: boolean
  /** What of the chat's management the machine takes from here; none when absent. */
  manage?: MeshConversationManage
  /** Another machine's chat can be named again there (`canRegenerateRemoteTitle`). */
  canRegenerateTitle?: boolean
  /** The chat's Auto compact switch as its machine reads it; offered where the machine takes it from here. */
  autoCompact?: AutoCompactSwitch | null
  /** The pull request its machine watches for it, by number, where the machine takes Stop watching from here. */
  watchedPullRequestNumber?: number | null
  /** This pairing may start a chat on the machine: New chat in project opens there, in this chat's project. */
  canNewChat?: boolean
  /** Its agent finished something nobody has been marked as missing, and the machine takes Mark unread. */
  canMarkUnread: boolean
  isDetachedWindow: boolean
  /** The chat's link, by its address on its environment; null while that environment's id is not known. */
  chatLink: string | null
  starred: boolean
  color: HighlightColor | null
  /** When it wakes, while it sleeps over there. */
  snoozedUntil: number | null
  autoSettle: boolean
  now: number
  /** Its agent is working, so Settle and Snooze wait, as they do on a local row. */
  working: boolean
  /** Move to project, where the chat's machine takes it from here; null leaves it off the menu. */
  move?: ChatMoveOffer | null
  /** A project picked on the Move to project page, by its folder there. */
  onMove?: (folder: string) => void
  /** The machines that the chat can continue on (`chatTransferMachines`); null leaves the row off the menu. */
  transfer?: readonly ChatTransferMachine[] | null
  onTransfer?: (machine: ChatTransferMachine) => void
  onClose: () => void
  onSelect: (action: EnvironmentChatMenuAction) => void
  onPickColor: (color: HighlightColor) => void
}) {
  const keybindings = useWorkspaceStore((s) => s.appSettings.keybindings)
  const keysOf = (commandId: string): string | undefined =>
    (inFront &&
      getEffectiveKeybindingLabel(commandId, keybindings, platformKeybindingsFromApiPlatform(clientPlatform()))) ||
    undefined
  const canCopyLink = clientSupports('deep-links') && chatLink !== null
  const snoozed = isSnoozedWorkspace({ snoozedUntil }, now)
  const where: ChatMenuPlace = local
    ? { kind: 'local' }
    : { kind: 'environment', machineName, marks, ...(manage ? { manage } : {}) }
  const workspace = local?.workspace ?? null
  const settled = workspace ? isSettledWorkspace(workspace) : false
  // New chat is about the project the row files under, which a pruned worktree
  // does not touch; Reveal is about THIS row's folder, so a missing one takes
  // it away (and says why).
  const newChatTarget = workspace ? newChatProjectTarget(workspace) : null
  const folderPathExists = Boolean(workspace?.folderPath) && !workspace?.folderMissing
  const revealUnavailable = Boolean(workspace?.folderPath) && workspace?.folderMissing === true
  const typeActions = local ? workspaceTypeRowActions(local.workspace, local.moduleOverrides) : []
  const snooze = snoozed
    ? ('wake' as const)
    : settled
      ? null
      : { disabled: workspace ? !canSnoozeWorkspace(workspace) : false }
  // Why Move to project is off, in a word beside it; null when it is on.
  const moveOff = !move
    ? null
    : (move.unavailable?.hint ??
      (working
        ? appCopy.workspace.sidebar.contextMenus.working
        : move.projects.every((project) => project.folder === move.current)
          ? appCopy.workspace.sidebar.contextMenus.noOtherProject
          : null))
  const page = (id: string): SlidingMenuPage | null => {
    if (id === MOVE_PAGE && move && onMove)
      return {
        title: appCopy.workspace.sidebar.contextMenus.moveToProject,
        content: <MoveToProjectPage offer={move} onMove={onMove} onClose={onClose} />,
      }
    if (id === MACHINE_PAGE && transfer && onTransfer)
      return {
        title: appCopy.workspace.sidebar.contextMenus.continueOnAnotherMachine,
        content: transfer.map((machine) => (
          <ChatMenuItem
            key={machine.route}
            icon={machine.identity ? <MachineGlyph identity={machine.identity} /> : undefined}
            tooltip={tips.continueOn(machine.name)}
            onClick={() => onTransfer(machine)}
          >
            {machine.name}
          </ChatMenuItem>
        )),
      }
    if (snooze && snooze !== 'wake')
      return snoozePage(id, {
        title: appCopy.workspace.sidebar.contextMenus.snoozeUntil,
        tooltip: (preset) => tips.snoozeUntil(preset.label, preset.whenLabel),
        onSelect,
      })
    return null
  }
  return (
    <ContextMenu
      x={x}
      y={y}
      ariaLabel={
        local
          ? appCopy.workspace.sidebar.contextMenus.workspaceActions(title)
          : appCopy.workspace.sidebar.contextMenus.chatActionsOn(title, machineName)
      }
      onClose={onClose}
      // One width for every page, as the "+" menu has: a page that slides in
      // does not widen the menu under the pointer.
      surfaceClassName="w-[280px]"
    >
      <SlidingMenu
        page={page}
        root={
          <>
            <ChatMenuItem tooltip={tips.open(where)} onClick={() => onSelect('open')}>
              {appCopy.workspace.sidebar.contextMenus.open}
            </ChatMenuItem>
            {canMarkUnread ? (
              <ChatMenuItem
                tooltip={tips.markUnread()}
                onClick={() => onSelect('mark-unread')}
                shortcut={keysOf('chat.markUnread')}
              >
                {appCopy.workspace.sidebar.contextMenus.markUnread}
              </ChatMenuItem>
            ) : null}
            {local || manage?.rename ? (
              <ChatMenuItem tooltip={tips.rename(where)} onClick={() => onSelect('rename')} shortcut="F2">
                {appCopy.workspace.sidebar.contextMenus.rename}
              </ChatMenuItem>
            ) : null}
            {(workspace ? canRegenerateTitleOf(workspace) : canRegenerateTitle) ? (
              <ChatMenuItem
                tooltip={tips.regenerateTitle()}
                onClick={() => onSelect('regenerate-title')}
                shortcut={keysOf('chat.regenerateTitle')}
              >
                {appCopy.workspace.sidebar.contextMenus.regenerateTitle}
              </ChatMenuItem>
            ) : null}
            {local ? (
              newChatTarget !== null ? (
                <ChatMenuItem
                  tooltip={tips.newChat(isProjectlessChatsRoot(newChatTarget))}
                  onClick={() => onSelect('new-chat')}
                >
                  {isProjectlessChatsRoot(newChatTarget)
                    ? appCopy.workspace.sidebar.contextMenus.newChatWithoutAProject
                    : appCopy.workspace.sidebar.contextMenus.newChatInProject}
                </ChatMenuItem>
              ) : null
            ) : canNewChat ? (
              <ChatMenuItem tooltip={tips.newChat(false, where)} onClick={() => onSelect('new-chat')}>
                {appCopy.workspace.sidebar.contextMenus.newChatInProject}
              </ChatMenuItem>
            ) : null}
            {local ? (
              folderPathExists ? (
                <ChatMenuItem tooltip={tips.reveal()} onClick={() => onSelect('reveal')}>
                  {appCopy.workspace.sidebar.contextMenus.revealFolder}
                </ChatMenuItem>
              ) : revealUnavailable ? (
                <ChatMenuItem
                  disabled
                  hint={appCopy.workspace.sidebar.contextMenus.missing}
                  tooltip={tips.revealUnavailable(where)}
                  onClick={() => undefined}
                >
                  {appCopy.workspace.sidebar.contextMenus.revealFolder}
                </ChatMenuItem>
              ) : null
            ) : (
              // Off, and saying why: the folder is on the other machine's disk.
              <ChatMenuItem
                disabled
                hint={appCopy.workspace.sidebar.contextMenus.on(machineName)}
                tooltip={tips.revealUnavailable(where)}
                onClick={() => undefined}
              >
                {appCopy.workspace.sidebar.contextMenus.revealFolder}
              </ChatMenuItem>
            )}
            {/* Its folder there, and so its project, changed: a page of
                that machine's projects (conversation-move.ts). Off while an
                agent works, as Settle is, and said why where it cannot move. */}
            {move ? (
              <SlidingMenuRow
                to={MOVE_PAGE}
                disabled={moveOff !== null}
                hint={moveOff ?? undefined}
                tooltip={move.unavailable?.why ?? tips.moveToProject(working, where)}
              >
                {appCopy.workspace.sidebar.contextMenus.moveToProject}
              </SlidingMenuRow>
            ) : null}
            {/* The chat and its work carried to another machine that has the
                same repository (chatTransfers.ts). */}
            {transfer ? (
              <SlidingMenuRow
                to={MACHINE_PAGE}
                disabled={transfer.length === 0}
                hint={transfer.length === 0 ? appCopy.workspace.sidebar.contextMenus.noOtherMachineHasIt : undefined}
                tooltip={tips.continueOnAnotherMachine(transfer.length > 0)}
              >
                {appCopy.workspace.sidebar.contextMenus.continueOnAnotherMachine}
              </SlidingMenuRow>
            ) : null}
            {canCopyLink ? (
              <ChatMenuItem tooltip={tips.copyLink()} onClick={() => onSelect('copy-link')}>
                {appCopy.workspace.sidebar.contextMenus.copyLinkToChat}
              </ChatMenuItem>
            ) : null}
            {/* Opened in that window, as a local row is moved to it. */}
            {isDetachedWindow ? (
              <ChatMenuItem tooltip={tips.moveToMainWindow()} onClick={() => onSelect('move-to-main-window')}>
                {appCopy.workspace.sidebar.contextMenus.moveToMainWindow}
              </ChatMenuItem>
            ) : (
              <ChatMenuItem tooltip={tips.moveToNewWindow()} onClick={() => onSelect('move-to-new-window')}>
                {appCopy.workspace.sidebar.contextMenus.moveToNewWindow}
              </ChatMenuItem>
            )}
            {marks || canSettle ? (
              <>
                <MenuDivider />
                {marks ? (
                  <ChatRestAndMarkItems
                    where={where}
                    keysOf={keysOf}
                    starred={starred}
                    color={color}
                    settle={settled ? 'unsettle' : canSettle ? 'settle' : null}
                    working={working}
                    snooze={snooze}
                    autoSettle={autoSettle}
                    // Auto compact is the rule of the machine that runs the chat,
                    // switched there where that machine takes it from here.
                    autoCompact={local || manage?.autoCompact ? autoCompact : null}
                    between={
                      <>
                        {/* A chat whose agent has its pull request watched reads as
                              working until it is woken; this ends the watch, there, and
                              leaves the chat as it is. Settle ends the watch too. */}
                        {watchedPullRequestNumber !== null ? (
                          <ChatMenuItem
                            tooltip={tips.stopWatching(watchedPullRequestNumber)}
                            onClick={() => onSelect('stop-watching')}
                          >
                            {appCopy.workspace.sidebar.contextMenus.stopWatching}
                            {watchedPullRequestNumber}
                          </ChatMenuItem>
                        ) : null}
                        {/* A run's chat is where a person notices a schedule doing
                              too much: this stops its next runs from here, and leaves
                              this chat (and any run still going) as it is. */}
                        {local?.schedule ? (
                          <ChatMenuItem
                            tooltip={tips.schedule(local.schedule.paused)}
                            onClick={() => onSelect('toggle-schedule-pause')}
                          >
                            {local.schedule.paused
                              ? appCopy.workspace.sidebar.contextMenus.resumeThisSchedule
                              : appCopy.workspace.sidebar.contextMenus.pauseThisSchedule}
                          </ChatMenuItem>
                        ) : null}
                      </>
                    }
                    onSelect={onSelect}
                    onPickColor={onPickColor}
                  />
                ) : (
                  <ChatMenuItem
                    disabled={working}
                    hint={working ? appCopy.workspace.sidebar.contextMenus.working : undefined}
                    tooltip={tips.settle(working)}
                    onClick={() => onSelect('toggle-settle')}
                  >
                    {appCopy.workspace.sidebar.contextMenus.settle}
                  </ChatMenuItem>
                )}
              </>
            ) : null}
            {typeActions.length > 0 ? (
              <>
                <MenuDivider />
                {typeActions.map((action) => (
                  <ChatMenuItem
                    key={action.id}
                    variant={action.variant}
                    tooltip={tips.typeAction(action.label)}
                    onClick={() => onSelect(`type-action:${action.id}`)}
                  >
                    {action.label}
                  </ChatMenuItem>
                ))}
              </>
            ) : null}
            {local?.canDelete && settled ? (
              <>
                <MenuDivider />
                <ChatMenuItem
                  variant="danger"
                  tooltip={tips.deleteSettled(where)}
                  onClick={() => onSelect('delete-settled')}
                >
                  {appCopy.workspace.sidebar.contextMenus.deleteChat}
                </ChatMenuItem>
              </>
            ) : null}
          </>
        }
      />
    </ContextMenu>
  )
}

type FolderMenuAction = 'new-chat' | 'reveal' | 'icon' | 'forget'

export function FolderContextMenu({
  x,
  y,
  group,
  remoteNewChat = false,
  projectColorKey: colorKey,
  projectColorSettled,
  projectColor,
  automaticProjectColor,
  onClose,
  onSelect,
  onPickProjectColor,
}: {
  x: number
  y: number
  group: FolderGroup | null
  /**
   * A header of a paired machine's project, on a machine this pairing may
   * start a chat on: New chat in project opens New chat there.
   */
  remoteNewChat?: boolean
  /** The project this header names, or null when it is not a project. */
  projectColorKey: string | null
  /** Whether that key is the project's FINAL one — see `canPickColor` below. */
  projectColorSettled: boolean
  /** The person's override for that project: a hue, `'none'`, or null for none. */
  projectColor: ProjectColorSetting | null
  /** The hue hashed from that project's key — what "Automatic" returns to. */
  automaticProjectColor: ProjectColor
  onClose: () => void
  onSelect: (action: FolderMenuAction) => void
  /** A hue, `'none'`, or null for "Automatic" (deletes the override). */
  onPickProjectColor: (color: ProjectColorSetting | null) => void
}) {
  if (!group) return null
  const canReveal = Boolean(group.fullPath) && !group.missing
  const canForget = Boolean(group.fullPath)
  const canCreateWorkspace = (Boolean(group.fullPath) && !group.missing) || (Boolean(group.remote) && remoteNewChat)
  // "Changed by you" (decision 5) — but only where there is a project to
  // change, and only once we know which project it IS. The "No folder" bucket
  // is not a project, and a remote group's root lives on another machine with
  // no identity to key by.
  //
  // The `settled` half is not cosmetic. Before the repository read lands the key
  // is the folder's PATH; a person who right-clicks a header in that first
  // second and picks a hue would have it written to `folder:/path`, and a beat
  // later the project is keyed `repo:…` and their choice has silently vanished
  // — leaving a stray override on a key nothing reads. Better to not offer the
  // control for that beat than to take a choice and lose it.
  const canPickColor = Boolean(colorKey) && projectColorSettled

  return (
    <ContextMenu
      x={x}
      y={y}
      ariaLabel={appCopy.workspace.sidebar.contextMenus.folderActions(group.displayName)}
      onClose={onClose}
      surfaceClassName="min-w-[220px]"
    >
      {canCreateWorkspace ? (
        <MenuItem onClick={() => onSelect('new-chat')}>
          {/* The "No project" header starts another chat of its kind, in a
              folder of its own, never one inside the root itself. */}
          {isProjectlessChatsRoot(group.fullPath)
            ? appCopy.workspace.sidebar.contextMenus.newChatWithoutAProject
            : appCopy.workspace.sidebar.contextMenus.newChatInProject}
        </MenuItem>
      ) : null}
      {canReveal ? (
        <MenuItem onClick={() => onSelect('reveal')}>{appCopy.workspace.sidebar.contextMenus.revealFolder}</MenuItem>
      ) : null}
      {/* The icon is a folder's, on this disk: a chosen file is a path here,
          so only a project with a folder that is present offers it. */}
      {canReveal && !isProjectlessChatsRoot(group.fullPath) ? (
        <MenuItem onClick={() => onSelect('icon')}>{appCopy.workspace.sidebar.contextMenus.projectIcon}</MenuItem>
      ) : null}
      {/* The same swatch control the row menu spends on "Highlight color", one
          menu up: a highlight is a tint a person puts ON a chat, a project
          colour is what the project IS, and the header is the one line that
          names the project. "Automatic" (the hashed hue), eight named hues,
          and "No colour" — the last for a project whose own logo already
          identifies it. */}
      {canPickColor ? (
        <ProjectColorSwatchRow
          label={appCopy.workspace.sidebar.contextMenus.projectColor}
          value={projectColor}
          automaticColor={automaticProjectColor}
          onPick={onPickProjectColor}
        />
      ) : null}
      {canCreateWorkspace && canForget ? <MenuDivider /> : null}
      {canForget ? (
        <MenuItem variant="danger" onClick={() => onSelect('forget')}>
          {appCopy.workspace.sidebar.contextMenus.forgetFolder}
        </MenuItem>
      ) : null}
    </ContextMenu>
  )
}

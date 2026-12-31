import { isWslHostId, type ExecutionHostId } from '../../../../../shared/execution-host'
import { meshConversationSessionId } from '../../../../../shared/tailnet-mesh'
import { copy as appCopy } from '../../../../../shared/copy'
import type { createEnvironmentChat } from '../../../studio/environmentDiscovery'
import { environmentCommandId } from '../../../studio/environmentStudio'
import {
  recordNewEnvironmentChat,
  recordStartingEnvironmentChat,
  startedEnvironmentChat,
} from '../../../studio/pendingChatChanges'
import type { ShowToastInput } from '../../../store/toastStore'
import { containerRoute } from '../agentComposer/ContainerMenu'
import type { RemoteNewChatLaunch } from '../agentComposer/NewAgentPanel'
import type { RemoteSeed } from '../agentComposer/newChatMachines'
import { rememberLaunchedSetup } from '../agentComposer/recentSetups'
import type { ChatLayoutRow } from '../../../../../shared/workspace'
import {
  keepNewChatDraft,
  newChatDraftHasContent,
  newChatDraftTitle,
  readNewChatDraft,
  sentNewChatDraft,
  type SentNewChatDraft,
} from '../agentComposer/newChatDraft'
import type { RemoteSessionOpenSpec, StartingChatMessage } from '../otherMachines/remoteSessionsModel'

// A chat agent started on another environment, whatever kind of machine it
// is: it is created THERE, on that machine's Studio, by this window's own
// client of it (`createEnvironmentChat`). The cli, prompt, model and preset
// are forwarded verbatim, so the machine's own refusals (a scope, a CLI it
// lacks, a folder it does not have) surface word for word, and it runs in that
// machine's conversation runtime. What opens here is the chat by its address:
// the same chat pane the sidebar opens for one of that machine's chats,
// following it by workspace and agent id.
//
// It does not wait for that machine, which answers only once it has cut the
// worktree and started the CLI. On Enter, New chat closes, and the chat's row
// and a pane with the message as sent are drawn at once under the create's
// command id (`recordStartingEnvironmentChat`, `StartingElsewhere`). The
// answer puts the chat in the row's place and its pane in the starting one's.
// A refusal takes the row away, hands the draft back to New chat (or to the
// Drafts list, when the person has moved on), and says why as a toast. A
// fresh container keeps New chat open on its setup steps until it answers. New
// chat may hold another draft by then, or more words, so the answer clears the
// draft that was sent and no other, and opens the chat only over that draft.

/** The chat that is starting in front of the window: what its pane draws. */
export type StartingInFront = {
  route: string
  commandId: string
  /** When the person sent it. */
  since: number
  message: StartingChatMessage
}

/** What starting a chat on another machine reaches of the window. */
export type EnvironmentNewChatDeps = {
  /** The window's New chat draft (`newChatDraft.ts`). */
  draftKey: string
  create: typeof createEnvironmentChat
  /** Close New chat on purpose, which forgets its draft. */
  closeNewChat: () => void
  /**
   * Forget the draft that a chat was started from, unless it was changed
   * since, and close New chat if it shows that draft. Answers whether it did.
   */
  closeSentNewChat: (sent: SentNewChatDraft) => boolean
  /** Whether New chat is open on this draft. */
  newChatShows: (draftId: string | null) => boolean
  /** Draw the starting chat in front of the window. */
  showStarting: (starting: StartingInFront) => void
  /** Let the starting chat go, when it is still the one in front. */
  letStartingGo: (commandId: string) => void
  /** Whether that starting chat is the one in front of the window now, shown or under a door. */
  startingInFront: (commandId: string) => boolean
  /** Whether that starting chat is showing now: in front, and no door or New chat over it. */
  startingShown: (commandId: string) => boolean
  /** Open New chat again on a kept draft, at the place on that machine that the chat was sent to. */
  reopenNewChat: (draftId: string | null, destination: RemoteSeed | null) => void
  /** Open the chat by its address (`openEnvironmentChatAt`), keeping the starting pane up while it lands when asked. */
  openChat: (spec: RemoteSessionOpenSpec, options: { replacesStarting: boolean }) => { landed: Promise<boolean> }
  toast: (toast: ShowToastInput) => void
  /**
   * Keep a folder that this computer names as a project of its New chat list:
   * the chat started in it has no record here that would. `hostId` is the
   * distribution that it started on.
   */
  rememberProject: (folder: string, hostId: ExecutionHostId | null) => void
  /**
   * Note the layout that the chat opens with, so that its view is laid out on
   * it when it arrives here (`rememberLaunchedLayout`), before that machine's
   * list names the chat.
   */
  rememberLayout?: (
    chat: { route: string; chatId: string },
    agent: { agentId: string; name: string },
    layout: ChatLayoutRow,
  ) => void
  now?: () => number
  commandId?: () => string
}

export async function startEnvironmentNewChat(
  launch: RemoteNewChatLaunch,
  deps: EnvironmentNewChatDeps,
): Promise<void> {
  const now = deps.now ?? Date.now
  const instant = !launch.container
  const commandId = (deps.commandId ?? environmentCommandId)()
  const sentAt = now()
  const folder = launch.noProject ? null : (launch.folder ?? launch.remoteWorkspaceRoot)
  // What New chat held as it was sent, for a refusal to hand back.
  const draft = instant ? readNewChatDraft(deps.draftKey) : null
  const sent = sentNewChatDraft(deps.draftKey)
  if (instant) {
    deps.closeNewChat()
    const message: StartingChatMessage = {
      machineName: launch.machineName,
      text: launch.prompt,
      images: launch.images ?? [],
      files: launch.files ?? [],
    }
    recordStartingEnvironmentChat({
      route: launch.route,
      chatId: commandId,
      // Named as a draft is, by its first words or what it carries, until its machine names it.
      title: newChatDraftTitle({
        folderPath: null,
        prompt: launch.prompt,
        images: draft?.images ?? [],
        files: launch.files ?? [],
        selection: null,
        engine: null,
        skills: [],
        mcpServers: [],
      }),
      folder,
      createdAt: sentAt,
      starting: message,
    })
    deps.showStarting({ route: launch.route, commandId, since: sentAt, message })
  }
  // Asked of that machine's Studio by this window itself.
  const created = await deps.create(
    { route: launch.route, name: launch.machineName },
    {
      commandId,
      ...(launch.noProject
        ? { noProject: true }
        : launch.folder
          ? { folder: launch.folder }
          : { workspaceId: launch.remoteWorkspaceId }),
      ...(launch.cli ? { cli: launch.cli } : {}),
      ...(launch.prompt ? { prompt: launch.prompt } : {}),
      ...(launch.cliModel ? { cliModel: launch.cliModel } : {}),
      // As named, either preset: the launcher showed it, and the chat
      // over there starts on it.
      permissionPreset: launch.permissionPreset,
      ...(launch.effort ? { effort: launch.effort } : {}),
      ...(launch.fast ? { fast: launch.fast } : {}),
      // A worktree cut for it there, or one the project has.
      ...(launch.worktree ? { worktree: launch.worktree } : {}),
      // The staged images, as bytes: staged there once the chat exists, and
      // its first message names them.
      ...(launch.images?.length ? { images: launch.images } : {}),
      // Files on this computer, read here and sent up with the first message.
      ...(launch.files?.length ? { files: launch.files } : {}),
      // That machine's skills, installed and run over there.
      ...(launch.skills?.length ? { skills: launch.skills } : {}),
      // A fresh container of its own, made by that machine at the place picked.
      ...(launch.container ? { container: launch.container } : {}),
      // The layout New chat picked, which that machine keeps and lists with
      // the chat, so that it opens on it here and on any desktop that opens it.
      ...(launch.openLayout ? { openLayout: launch.openLayout } : {}),
      // Its making, step by step, which New chat shows where the greeting was.
      ...(launch.onContainerSetup
        ? { onContainerSetup: (steps: string[]) => launch.onContainerSetup?.({ steps }) }
        : {}),
    },
  )
  // A container that could not be set up is said in New chat, after the steps that it took.
  if (!created.ok && launch.container && launch.onContainerSetup) {
    launch.onContainerSetup({ steps: [], failed: created.message })
    // A person who has left it meanwhile is told where they are.
    if (!deps.newChatShows(sent.id))
      deps.toast({
        tone: 'error',
        title: appCopy.workspace.workspaceManager.couldNotStartAChat(launch.machineName),
        description: appCopy.workspace.workspaceManager.yourMessageIsInDrafts(created.message),
      })
    return
  }
  if (!created.ok) {
    if (instant) {
      startedEnvironmentChat(launch.route, commandId, null)
      const kept = draft && newChatDraftHasContent(draft) ? keepNewChatDraft(draft) : null
      // New chat opens again on what was sent, at the same place on the same
      // machine, while the person is still looking at it starting. Otherwise
      // the draft waits in Drafts, and a door the person opened stays open.
      // Either way the starting pane goes, so it does not come back when a
      // door over it closes.
      const shown = deps.startingShown(commandId)
      deps.letStartingGo(commandId)
      if (shown) deps.reopenNewChat(kept, destinationOf(launch))
    }
    deps.toast({
      tone: 'error',
      title: appCopy.workspace.workspaceManager.couldNotStartAChat(launch.machineName),
      description: created.message,
    })
    return
  }
  rememberLaunchedSetup(launch)
  // A WSL distribution and a fresh container are given a folder of this
  // computer's project list, spelled as this computer spells it. Any other
  // machine's folder is that machine's, which lists its own projects.
  if (folder && (launch.container || isWslHostId(launch.route)))
    deps.rememberProject(folder, isWslHostId(launch.route) ? launch.route : null)
  const remoteSessionId = meshConversationSessionId(created.workspaceId, created.agentId)
  // Where the chat runs there, as that machine answered: a worktree it cut
  // or the one picked, and its branch. A machine that cuts worktrees but
  // does not say where (a build from before the answer named it) leaves
  // a new one's branch unnamed rather than the checkout's, which it is not.
  const ranIn =
    created.worktree ??
    (launch.worktree?.kind === 'existing'
      ? { path: launch.worktree.path, branch: launch.branch }
      : launch.worktree?.kind === 'new'
        ? { path: null, branch: null }
        : null)
  const branch = ranIn ? ranIn.branch : launch.branch
  const started = () =>
    deps.toast({
      tone: 'good',
      title: appCopy.workspace.workspaceManager.chatStartedOn(launch.machineName),
      description: appCopy.workspace.workspaceManager.in(
        created.title,
        launch.remoteWorkspaceName,
        branch ? ` · ${branch}` : '',
      ),
    })
  // The chat is that machine's, at the address it answered: opened here by
  // it, whatever kind of machine it is (`chat_view.open`), on the agent it
  // started with.
  const inFront = instant || deps.closeSentNewChat(sent)
  // A chat in a fresh container runs in that container, reached as any
  // saved machine is, by the machine that the answer names.
  const route = created.container ? containerRoute(created.container.machine) : launch.route
  // Its row is drawn as its machine answered until that machine's list names
  // it: in the starting row's place, when there was one.
  const made = {
    route,
    chatId: created.workspaceId,
    title: created.title,
    folder,
    createdAt: now(),
    ...(instant ? { sentAt } : {}),
  }
  if (instant) startedEnvironmentChat(launch.route, commandId, made)
  else recordNewEnvironmentChat(made)
  // A person who has moved on from the starting pane is left where they
  // are: the chat is in its row for them.
  // Laid out on the layout that New chat picked, before its layout is first
  // drawn: when it opens below, or when the person opens it later from its row.
  if (launch.openLayout)
    deps.rememberLayout?.(
      { route, chatId: created.workspaceId },
      { agentId: created.agentId, name: created.title },
      launch.openLayout,
    )
  if (instant && !deps.startingInFront(commandId)) return
  if (!inFront) {
    started()
    return
  }
  const { landed } = deps.openChat(
    {
      route,
      machineName: launch.machineName,
      chatId: created.workspaceId,
      environmentId: null,
      agent: {
        agentId: created.agentId,
        sessionId: remoteSessionId,
        title: created.title,
        cli: launch.cli ?? null,
      },
      agentAsked: true,
      title: created.title,
      workspaceName: created.title,
      workspaceRoot: launch.remoteWorkspaceRoot,
      repository: launch.remoteRepository,
    },
    { replacesStarting: instant },
  )
  // A chat that showed at once needs no word that it started: its row and pane say so.
  if (!instant) started()
  const opened = await landed
  // The chat's own pane is up: the starting one gives way to it.
  if (instant) deps.letStartingGo(commandId)
  if (!opened)
    deps.toast({
      tone: 'error',
      title: appCopy.workspace.workspaceManager.startedOnButNoPane(launch.machineName),
      description: appCopy.workspace.workspaceManager.findItInTheSidebar(created.title),
    })
}

/** Where on its machine a chat was sent: a project there, a folder typed for it, or no project. */
function destinationOf(launch: RemoteNewChatLaunch): RemoteSeed | null {
  if (launch.noProject) return { route: launch.route, workspaceId: '', noProject: true }
  if (launch.remoteWorkspaceId) return { route: launch.route, workspaceId: launch.remoteWorkspaceId }
  if (launch.folder) return { route: launch.route, workspaceId: '', folder: launch.folder }
  return null
}

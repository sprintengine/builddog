import { copy as appCopy } from '../../../../../shared/copy'
import type { createEnvironmentChat, EnvironmentChatLaunch } from '../../../studio/environmentDiscovery'
import { environmentCommandId } from '../../../studio/environmentStudio'
import type { ShowToastInput } from '../../../store/toastStore'
import { chatAddressIn } from '../../panels/agentChat/chatMemoryKeys'
import type { PendingComposerSend } from '../../panels/agentChat/draftStore'
import { keptPictures } from '../../panels/agentChat/useComposerDraft'
import type { RemoteNewChatLaunch } from '../agentComposer/NewAgentPanel'
import { rememberLaunchedSetup } from '../agentComposer/recentSetups'
import { errorMessage } from '../../../../../shared/errors'

// "+" ▸ New agent beside a chat that another machine holds. The agent is made
// there, by that machine's Studio, in the chat it was asked beside
// (`conversation.create` without `newChat`), and no record of it is written
// here: its tab names it by the id that machine answers, and draws it from
// that machine's list as the chat's other agents are drawn. The tab waits as
// it is until then. What it sent is held for it (`newAgentTabLaunch.ts`), so a
// refusal leaves everything that was typed in it, even when the person has
// turned to another chat. If the tab was closed, the message goes to Drafts.

/** Hand a message to the composer of an agent, which offers it again when it opens. */
export type GiveBack = (address: string, agentId: string, send: PendingComposerSend) => void

/** What the panel chose for an agent, as the machine that makes it is asked for it. */
export function launchedWith(launch: RemoteNewChatLaunch): Partial<EnvironmentChatLaunch> {
  return {
    ...(launch.cli ? { cli: launch.cli } : {}),
    ...(launch.prompt ? { prompt: launch.prompt } : {}),
    ...(launch.cliModel ? { cliModel: launch.cliModel } : {}),
    permissionPreset: launch.permissionPreset,
    ...(launch.effort ? { effort: launch.effort } : {}),
    ...(launch.fast ? { fast: launch.fast } : {}),
    ...(launch.images?.length ? { images: launch.images } : {}),
    ...(launch.files?.length ? { files: launch.files } : {}),
    ...(launch.skills?.length ? { skills: launch.skills } : {}),
  }
}

/** The first message of an agent that was made without it, handed to that agent's composer. */
export function giveBackFirstMessage(
  made: { environmentId?: string | null; workspaceId: string; agentId: string },
  launch: RemoteNewChatLaunch,
  giveBack: GiveBack,
): void {
  const address = chatAddressIn(made.environmentId ?? null, made.workspaceId)
  if (!address) return
  giveBack(address, made.agentId, {
    text: launch.prompt,
    skillIds: launch.skills ?? [],
    mentions: [],
    files: launch.files ?? [],
    ...keptPictures(launch.images ?? []),
    commandId: environmentCommandId(),
    localTurnId: environmentCommandId(),
    fromDraft: true,
    at: Date.now(),
  })
}

/** What a new agent on another machine reaches of the window. */
export type EnvironmentNewAgentDeps = {
  create: typeof createEnvironmentChat
  /** Turn the New agent tab into the agent's, or dock the agent when that tab is gone. */
  placeTab: (agentId: string, name: string) => void
  /** Keep what was sent: in its tab, or in Drafts when that tab was closed. */
  refused: () => 'tab' | 'drafts'
  /** For a message that was not sent. */
  giveBack: GiveBack
  toast: (toast: ShowToastInput) => void
}

export async function startEnvironmentNewAgent(
  launch: RemoteNewChatLaunch,
  deps: EnvironmentNewAgentDeps,
): Promise<void> {
  const asked = deps.create(
    { route: launch.route, name: launch.machineName },
    {
      workspaceId: launch.remoteWorkspaceId,
      joinsChat: true,
      ...launchedWith(launch),
    },
  )
  // An ask that threw is a refusal too.
  const created = await asked.catch((error: unknown) => ({
    ok: false as const,
    message: errorMessage(error),
  }))
  const words = appCopy.workspace.workspaceManager
  if (!created.ok) {
    deps.toast({
      tone: 'error',
      title: words.couldNotStartAnAgent(launch.machineName),
      description: deps.refused() === 'drafts' ? words.yourMessageIsInDrafts(created.message) : created.message,
    })
    return
  }
  if (created.firstMessageFailed !== undefined) {
    giveBackFirstMessage(created, launch, deps.giveBack)
    deps.toast({
      tone: 'error',
      title: words.agentStartedWithoutItsMessage,
      description: created.firstMessageFailed,
    })
  } else rememberLaunchedSetup(launch)
  deps.placeTab(created.agentId, created.title)
}

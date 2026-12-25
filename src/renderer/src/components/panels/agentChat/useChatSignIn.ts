import { useCallback, useMemo } from 'react'
import { agentSignInName } from '../../../../../../packages/client-runtime/src/public'
import { parseEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import { cliForConversationProvider, conversationSignIn } from '../../../../../shared/conversation-harness'
import type { ConversationCliRuntimeOverrides } from '../../../../../shared/conversation-runtime'
import { isWslHostId, type ExecutionHostId } from '../../../../../shared/execution-host'
import { isCustomAgentCli } from '../../../../../shared/custom-agents'
import { errorMessage } from '../../../../../shared/errors'
import { copy } from '../../../../../shared/copy'
import { customAgentName } from '../../../utils/customAgentNames'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatSignInFlow } from './ChatSignIn'
import { chatSignInProviderId, openCliSignInTerminal, wslSignInRuntimes } from './cliSignIn'
import { localConversationTransport, useConversationTransport } from './conversationTransport'

/** The ways that the CLI of one chat, or of one of its sub-agents, can be signed in from here. */
export type ChatSignInWays = {
  /** The CLI's own sign-in, run with no terminal on the server that runs the chat. */
  flow?: ChatSignInFlow
  /**
   * Some other way: a terminal on this computer, or the dialog of an SSH
   * machine or a container. `finished` where it is answered once signed in,
   * which a terminal is not.
   */
  open?: () => Promise<{ ok: true; finished: boolean } | { ok: false; message: string }>
  /** What is signed in to: "Claude Code". */
  name?: string
}

/** How the CLI that `agentId` runs on is signed in, over the transport of the chat that is drawn. */
export function useChatSignIn(input: {
  /** The workspace here that holds the pane. */
  workspaceId: string
  /** The chat as the server that runs it knows it, which for a chat on another machine is not `workspaceId`. */
  chatId: string
  agentId: string
  providerId: string | undefined
  /** The host that the chat's CLI runs on (`chatHostIdOf`). */
  chatHostId: ExecutionHostId | undefined
  cliRuntimes: ConversationCliRuntimeOverrides
}): ChatSignInWays {
  const { workspaceId, chatId, agentId, providerId, chatHostId, cliRuntimes } = input
  const transport = useConversationTransport()
  const hostSettings = useWorkspaceStore((s) => s.appSettings.hosts)
  // Only this machine's chats on a CLI Studio can open a sign-in for (Claude
  // Code, Kimi Code) sign in through it; a paired machine's chat would need
  // signing in over there.
  // A chat on an SSH machine or in a container signs in there, whichever CLI
  // it runs (phase 8). Where this window reaches neither, such a chat has
  // nowhere to sign in: this computer's CLI is not the one the chat runs.
  const chatRoute = transport.environment.route ? parseEnvironmentRoute(transport.environment.route) : null
  const machineId = chatRoute?.kind === 'ssh' ? chatRoute.machine : null // chat-locality-allow: an SSH machine's chat signs in by its saved id
  // A chat in a WSL distribution signs in there, in a terminal this PC's
  // Studio opens in the distribution: the distribution's own Studio has none.
  const wslSignInHostId = isWslHostId(chatHostId) ? chatHostId : null
  const signInProviderId = chatSignInProviderId({
    providerId,
    machineId,
    machinesOn: window.api?.containersEnabled === true,
    providerSignIn: transport.capabilities.providerSignIn,
    wslHostId: wslSignInHostId,
    localSignIn: localConversationTransport.capabilities.providerSignIn,
  })
  // The agent's own sign-in, run with no terminal on the server that runs the
  // chat, whichever machine that is: this computer, a WSL distribution, an
  // SSH machine, a container or a paired desktop. That server points it at
  // the config folder that the chat's agent uses. The other ways (`open`)
  // are for a CLI that has no such sign-in, or a server too old to run one.
  const signInCli = cliForConversationProvider(providerId)
  const signInFlowName = agentSignInName(signInCli)
  const providerSource = transport.services.providers
  const signInFlow = useMemo((): ChatSignInFlow | undefined => {
    const { signInStart, signInPaste, signInWait, signInCancel } = providerSource
    if (!transport.capabilities.providerSignInFlow || !signInFlowName || !providerId) return undefined
    if (!signInStart || !signInPaste || !signInWait || !signInCancel) return undefined
    // This PC's chat in a folder inside a WSL distribution runs its agent
    // there, through wsl.exe. This PC's sign-in with no terminal is not told
    // that host, so it would sign in to Windows' folder. Such a chat keeps the
    // terminal that opens in the distribution (`open`).
    if (wslSignInHostId && chatRoute?.kind !== 'wsl') return undefined // chat-locality-allow: a WSL folder's chat signs in inside the distribution
    return {
      name: signInFlowName,
      start: () => signInStart({ providerId, workspaceId: chatId, agentId }),
      paste: (id, code) => signInPaste({ id, code }),
      wait: (id) => signInWait({ id }),
      cancel: (id) => signInCancel({ id }),
    }
  }, [
    providerSource,
    transport.capabilities.providerSignInFlow,
    signInFlowName,
    providerId,
    chatId,
    agentId,
    wslSignInHostId,
    chatRoute?.kind,
  ])
  const open = useCallback(async (): Promise<{ ok: true; finished: boolean } | { ok: false; message: string }> => {
    if (!signInProviderId) return { ok: false, message: copy.panels.agentChatView.theTerminalCouldNotStart }
    const refused = (why: string) => ({ ok: false as const, message: copy.panels.agentChatView.signInDidNotOpen(why) })
    try {
      const result = await openCliSignInTerminal({
        workspaceId,
        providerId: signInProviderId,
        cliRuntimes: wslSignInHostId ? wslSignInRuntimes(signInProviderId, wslSignInHostId, hostSettings) : cliRuntimes,
        machineId,
      })
      // Said as what did not happen, with the reason after it, rather than
      // the bare reason.
      return result.ok ? { ok: true, finished: machineId !== null } : refused(result.message)
    } catch (err) {
      return refused(errorMessage(err, copy.panels.agentChatView.theTerminalCouldNotStart))
    }
  }, [signInProviderId, workspaceId, cliRuntimes, machineId, wslSignInHostId, hostSettings])
  return {
    flow: signInFlow,
    open: signInProviderId ? open : undefined,
    name:
      signInCli && isCustomAgentCli(signInCli)
        ? customAgentName(signInCli)
        : (conversationSignIn(signInCli)?.name ?? signInFlowName ?? undefined),
  }
}

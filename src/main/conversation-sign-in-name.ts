import { agentSignInName } from '../../packages/client-runtime/src/public'
import { conversationSignIn } from '../shared/conversation-harness'
import { customAgentNameFromId, isCustomAgentCli } from '../shared/custom-agents'
import { customAgentStore } from '../server/custom-agents/custom-agent-store'

/** What a chat's CLI signs in to, as its sign-in button names it; its id for one that has no sign-in here. */
export function conversationSignInName(cli: string): string {
  if (isCustomAgentCli(cli)) return customAgentStore().get(cli)?.name ?? customAgentNameFromId(cli)
  return agentSignInName(cli) ?? conversationSignIn(cli)?.name ?? cli
}

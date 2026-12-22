import { agentSignInName } from '../../packages/client-runtime/src/public'
import { conversationSignIn } from '../shared/conversation-harness'

/** What a chat's CLI signs in to, as its sign-in button names it; its id for one that has no sign-in here. */
export function conversationSignInName(cli: string): string {
  return agentSignInName(cli) ?? conversationSignIn(cli)?.name ?? cli
}

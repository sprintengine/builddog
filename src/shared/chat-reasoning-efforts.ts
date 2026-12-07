// The effort levels that each chat provider runs, which its capabilities
// report as `reasoningEfforts`. A CLI's manifest can declare more levels than
// its chat runs: the rest run only in its terminal. A components panel's
// AgentPicker offers only these, the extension SDK's testing kit mirrors
// them, and a drift test ties the two together.

import { conversationProviderForCli } from './conversation-harness'

/** The levels that a Claude Code chat runs. */
export const CLAUDE_AGENT_REASONING_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** The levels that a Codex chat runs. Codex's terminal also runs `max` and `ultra`. */
export const CODEX_CHAT_REASONING_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh']

const BY_PROVIDER: Readonly<Record<string, readonly string[]>> = {
  'claude-agent': CLAUDE_AGENT_REASONING_EFFORTS,
  'codex-agent': CODEX_CHAT_REASONING_EFFORTS,
}

/** The levels that a chat on this CLI runs: none for a CLI whose chat provider takes no effort. */
export function chatReasoningEfforts(cli: string): readonly string[] {
  const providerId = conversationProviderForCli(cli)
  return (providerId && BY_PROVIDER[providerId]) || []
}

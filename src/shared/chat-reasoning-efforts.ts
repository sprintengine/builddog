// The effort levels that each chat provider runs on any model, which its
// capabilities report as `reasoningEfforts`. A model that lists its own levels
// runs those instead (`modelEfforts` in chat-model-traits.ts), and that is how a
// chat reaches the ones that only some models have. The extension SDK's testing
// kit mirrors these, and a drift test ties the two together.

import { conversationProviderForCli } from './conversation-harness'

/** The levels that a Claude Code chat runs. */
export const CLAUDE_AGENT_REASONING_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** The levels that a Codex chat runs. A model can list `max`, `ultra` and `persistent` besides. */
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

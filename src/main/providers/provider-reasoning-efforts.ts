// The effort levels that each chat provider runs, which its capabilities
// report as `reasoningEfforts`. A CLI's manifest can declare more levels than
// its chat runs: the rest run only in its terminal. The extension SDK's
// testing kit mirrors these lists, and a drift test ties the two together.

/** The levels that a Claude Code chat runs. */
export const CLAUDE_AGENT_REASONING_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** The levels that a Codex chat runs. Codex's terminal also runs `max` and `ultra`. */
export const CODEX_CHAT_REASONING_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh']

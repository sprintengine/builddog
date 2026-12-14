// The agent runtimes whose config folder BuildDog knows, and the runtime of
// each agent CLI, shared so that a window can tell which agents BuildDog's own
// setup gives a folder of their own. Where each folder is lives in
// server/platform/agent-config-dirs.ts.

/** The runtimes whose config folder BuildDog knows, named as their folders in `~/.builddog/agents/` are. */
export const AGENT_CONFIG_RUNTIMES = [
  'claude',
  'codex',
  'opencode',
  'cursor',
  'grok',
  'kimi',
  'gemini',
  'antigravity',
] as const

export type AgentConfigRuntime = (typeof AGENT_CONFIG_RUNTIMES)[number]

// The id of each agent CLI and provider that BuildDog starts
// (`resources/plugins/*/plugin.json`), and the runtime whose folder it uses.
// Muse is left out because BuildDog does not start it yet: it declares no
// agent state, and its config folder is not documented.
const RUNTIME_OF_CLI: Readonly<Record<string, AgentConfigRuntime>> = {
  'claude-code': 'claude',
  'claude-agent': 'claude',
  'kimi-claude': 'claude',
  zai: 'claude',
  codex: 'codex',
  'codex-agent': 'codex',
  opencode: 'opencode',
  'opencode-agent': 'opencode',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  grok: 'grok',
  'grok-agent': 'grok',
  'kimi-code': 'kimi',
  'kimi-code-agent': 'kimi',
  antigravity: 'antigravity',
  'antigravity-agent': 'antigravity',
}

/** The runtime whose config folder an agent CLI or provider uses, or null for one that has none. */
export function agentConfigRuntimeOfCli(cli: string): AgentConfigRuntime | null {
  return Object.hasOwn(RUNTIME_OF_CLI, cli) ? RUNTIME_OF_CLI[cli] : null
}

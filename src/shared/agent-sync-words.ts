import type { AgentSyncHolds } from '../../packages/studio-protocol/src/agent-sync'
import { copy } from './copy'

// What the agents' setups are called, in Settings and in first-run setup.

const words = copy.settings.agentSyncSection

/** A runtime's name, as a person knows it. */
export function agentSyncRuntimeName(runtime: string): string {
  return words.runtimeNames[runtime] ?? runtime
}

/** What a runtime's setup holds, in words: "CLAUDE.md, 14 skills, 3 plugins, 5 MCP servers". */
export function agentSyncHoldsWords(holds: AgentSyncHolds | null): string {
  if (!holds) return ''
  const parts = [
    holds.instructions,
    holds.skills > 0 ? words.skills(holds.skills) : null,
    holds.plugins > 0 ? words.plugins(holds.plugins) : null,
    holds.mcpServers > 0 ? words.mcpServers(holds.mcpServers) : null,
  ].filter((part): part is string => Boolean(part))
  return parts.join(', ')
}

// The one-time import names a runtime as its folder in BuildDog's setup is
// named (`claude`), and a row shows it with the mark and the name of the
// agent CLI that runs it (`claude-code`).
const CLI_OF_IMPORT_RUNTIME: Readonly<Record<string, string>> = { claude: 'claude-code', kimi: 'kimi-code' }

/** The agent CLI that a runtime of the one-time import is shown as. */
export function agentSetupImportCli(runtime: string): string {
  return Object.hasOwn(CLI_OF_IMPORT_RUNTIME, runtime) ? CLI_OF_IMPORT_RUNTIME[runtime] : runtime
}

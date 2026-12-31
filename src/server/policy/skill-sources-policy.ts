import type { McpServerConfig } from '../../shared/ipc/mcp'
import { copy } from '../../shared/copy'
import { LOCAL_SKILL_SOURCE_ID_PREFIX } from '../../shared/skills'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { policyAllowsSkillSource } from '../../shared/policy/skill-sources'
import { machinePolicy } from './machine-policy'

// Where skills and plugins may come from under this machine's managed policy
// (docs/managed-policy.md, `limits.skills.allowSources`). The skills service
// asks before it reads or installs from a source. Of what was installed earlier
// from a source that is refused now, a skill stops an agent's start until the
// person removes it (`main/skills/refused-skills.ts`), and an MCP server is
// left out of launches here and taken out of the CLIs' configs by
// `main/mcp-config-service.ts`.

/** Why a source is refused, in words for the person, or null when it may be used. */
export function skillSourceRefusal(source: string, policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllowsSkillSource(policy, source)) return null
  const name = source.startsWith(LOCAL_SKILL_SOURCE_ID_PREFIX)
    ? source.slice(LOCAL_SKILL_SOURCE_ID_PREFIX.length)
    : source.replace(/^github:/u, '')
  return copy.server.policy.skillSourceRefused(policy!.organization, name)
}

/** Whether an MCP server came with a plugin whose source is refused now. */
export function mcpServerRefused(server: McpServerConfig): boolean {
  return server.source === 'source' && !!server.sourceRef && skillSourceRefusal(server.sourceRef.sourceId) !== null
}

/** The person's MCP servers as agents may have them: a refused one counts as switched off. */
export function mcpServersUnderPolicy(
  servers: Readonly<Record<string, McpServerConfig>>,
): Record<string, McpServerConfig> {
  return Object.fromEntries(
    Object.entries(servers).map(([id, server]) => [
      id,
      server.enabled && mcpServerRefused(server) ? { ...server, enabled: false } : server,
    ]),
  )
}

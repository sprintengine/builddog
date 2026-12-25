import {
  conversationPermissionModes,
  conversationPermissionPresetRefusals,
} from '../../../../../shared/conversation-harness'
import {
  capPermissionPreset,
  policyAllowsAgent,
  policyAllowsPermissionLevel,
  policyPermissionCap,
} from '../../../../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../../../../shared/policy/policy-schema'
import type { AgentCli, CliPermissionPreset, PluginCatalogEntry } from '../../../../../shared/workspace'

// What a picker offers under the managed policy of the machine that the agent
// will run on (docs/managed-policy.md). That machine refuses the rest itself,
// so this only keeps a picker from offering what would be refused. The
// catalogue stays whole for everything else: an old chat still reads its
// agent's name and settings from it.

/** The levels, `none` aside, that a launch of `cli` can be held to. */
function levelsOf(cli: AgentCli, launch: 'chat' | 'terminal', entry: PluginCatalogEntry | undefined): string[] | null {
  // As the permission menu lists them: a read-only mode only where it is a level's own.
  const modes = (entry?.permissionModes ?? []).filter((mode) => !mode.readOnly || mode.id === mode.level)
  if (launch === 'terminal') return entry?.permissionModes ? modes.map((mode) => mode.level) : null
  const refused = conversationPermissionPresetRefusals(cli)
  const own = conversationPermissionModes(cli)
  return [
    ...(['manual', 'auto', 'bypass'] as const).filter((preset) => !refused[preset]),
    ...modes.filter((mode) => own.includes(mode.id)).map((mode) => mode.level),
  ]
}

/**
 * The options that the policy lets a launch start: the agents that it allows,
 * without those that have no level within its permission cap. A CLI whose
 * levels are not known here stays, and its launch says why if it is refused.
 */
export function optionsUnderPolicy<T extends { value: AgentCli }>(
  options: T[],
  policy: ManagedPolicy | null,
  launch: 'chat' | 'terminal',
  entries: readonly PluginCatalogEntry[] | null | undefined,
): T[] {
  if (!policy) return options
  const cap = policyPermissionCap(policy)
  return options.filter(({ value: cli }) => {
    if (!policyAllowsAgent(policy, cli)) return false
    if (!cap || cap === 'bypass') return true
    const levels = levelsOf(
      cli,
      launch,
      entries?.find((entry) => entry.id === cli),
    )
    return !levels || levels.some((level) => policyAllowsPermissionLevel(policy, level))
  })
}

/** What a launch runs at under the policy's cap. A level that the cap takes down loses the CLI's own mode too. */
export function permissionUnderPolicy(
  policy: ManagedPolicy | null,
  preset: CliPermissionPreset,
  mode: string | undefined,
): { preset: CliPermissionPreset; mode: string | undefined } {
  const capped = capPermissionPreset(policy, preset)
  return { preset: capped, mode: capped === preset ? mode : undefined }
}

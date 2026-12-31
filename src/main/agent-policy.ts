import { copy } from '../shared/copy'
import {
  DEFAULT_CLI_PERMISSION_PRESET,
  parseCliPermissionPreset,
  type CliPermissionPreset,
} from '../shared/cli-permission-preset'
import type { CliPermissionSetting } from '../shared/cli-permission-mode'
import { isCustomAgentCli } from '../shared/custom-agents'
import type { PluginManifest } from '../shared/plugin-manifest'
import {
  capPermissionPreset,
  policyAgentEnv,
  policyAllowsAgent,
  policyAllowsCustomAgents,
  policyCapStopsCustomAgents,
  policyPermissionCap,
  STRICTEST_PERMISSION_LEVEL,
} from '../shared/policy/policy-limits'
import { machinePolicy } from '../server/policy/machine-policy'
import { POLICY_PERMISSION_CAPS, type PolicyPermissionCap } from '../shared/policy/policy-schema'

// Agent launches under the managed policy (docs/managed-policy.md): which CLIs
// may start, the environment that the policy pins for each, and the most that
// an agent may do without asking. Every launch on this machine asks here, a
// chat's and a terminal agent's alike, whichever client asked for it, so a
// paired window and the phone are held to this machine's policy.

/** Why the policy refuses to start a CLI, in words, or null when it may start. */
export function agentPolicyRefusal(cli: string | null | undefined): string | null {
  const policy = machinePolicy()
  if (!policy || !cli || policyAllowsAgent(policy, cli)) return null
  if (isCustomAgentCli(cli)) {
    if (policyCapStopsCustomAgents(policy)) return copy.main.agentPolicy.customCannotBeHeldToTheCap(policy.organization)
    if (!policyAllowsCustomAgents(policy)) return copy.main.agentPolicy.customNotAllowed(policy.organization)
  }
  return copy.main.agentPolicy.notAllowed(policy.organization, cli)
}

/**
 * A launch's permission level, held to the policy's cap. A level that the cap
 * takes down loses the CLI's own mode too, because that mode belonged to the
 * looser level. The tools that the launch asked to use without asking go as
 * well when the cap does not allow that (`unaskedToolsRefusal`), so no caller
 * has to remember them.
 */
export function withPolicyPermissionCap<
  T extends { permissionPreset?: CliPermissionPreset; permissionMode?: string; allowedTools?: string[] },
>(input: T): T {
  const policy = machinePolicy()
  if (!policy) return input
  if (input.allowedTools && unaskedToolsRefusal()) {
    const { allowedTools: _tools, ...rest } = input
    input = rest as T
  }
  // Don't ask is a mode of the Manual level that lets the person's own allow
  // rules in the CLI answer, so a cap of Manual runs the plain level instead.
  if (input.permissionMode === DONT_ASK_MODE && savedRulesRefusal()) {
    const { permissionMode: _mode, ...rest } = input
    input = rest as T
  }
  const asked = input.permissionPreset ?? DEFAULT_CLI_PERMISSION_PRESET
  const capped = capPermissionPreset(policy, asked)
  if (capped === asked) return input
  const { permissionMode: _mode, ...rest } = input
  return { ...rest, permissionPreset: capped } as T
}

/**
 * Why nobody may name tools here that an agent uses without asking, in words,
 * or null when they may. Such a tool runs as it would under Bypass, so any cap
 * below Bypass refuses it.
 */
export function unaskedToolsRefusal(): string | null {
  const policy = machinePolicy()
  const cap = policyPermissionCap(policy)
  if (!policy || !cap || cap === 'bypass') return null
  return copy.main.agentPolicy.unaskedToolsNotAllowed(policy.organization)
}

/** Whether the policy holds agents here to a level that asks before some of what they do. */
export function policyAsksFirst(): boolean {
  const cap = policyPermissionCap(machinePolicy())
  return cap === 'manual' || cap === 'auto'
}

/** The mode in which Claude Code and Grok run what the person's own allow rules cover and refuse the rest. */
const DONT_ASK_MODE = 'dontAsk'

/**
 * Why a rule that a person saved ("Always allow", or "Allow for this
 * conversation") does not answer for them here, in words, or null when it
 * does. A cap of Manual promises that a person is asked before every change,
 * and a saved rule is an answer that was given before. The rules are kept, and
 * work again when the cap is lifted.
 */
export function savedRulesRefusal(): string | null {
  const policy = machinePolicy()
  if (!policy || policyPermissionCap(policy) !== 'manual') return null
  return copy.main.agentPolicy.savedRulesNotAllowed(policy.organization)
}

/**
 * Why a program may not allow an agent's request here, in words, or null when
 * it may: an extension, or an app that is paired with this machine. An allow
 * that a program gives is one that nobody was asked for, so any cap below
 * Bypass leaves it to a person. A program may still deny, and it may still
 * answer a question or a plan, which let no tool run.
 */
export function programAllowRefusal(): string | null {
  return unaskedToolsRefusal() && copy.main.agentPolicy.onlyAPersonAllows(machinePolicy()!.organization)
}

/**
 * The same for a terminal that BuildDog runs an agent in, where the CLI asks in
 * the terminal itself: a key that a program sends there can be the allow.
 */
export function programTypingRefusal(): string | null {
  return unaskedToolsRefusal() && copy.main.agentPolicy.onlyAPersonTypes(machinePolicy()!.organization)
}

/** The same for an agent whose chat is shown nowhere, where no person can answer either. */
export function hiddenRequestRefusal(): string | null {
  return unaskedToolsRefusal() && copy.main.agentPolicy.nobodyCanAllow(machinePolicy()!.organization)
}

/** What a chat says when it was asked to start with such tools and starts without them; undefined when it keeps them. */
export function startedWithoutUnaskedTools(): string | undefined {
  return unaskedToolsRefusal()
    ? copy.main.agentPolicy.startedWithoutUnaskedTools(machinePolicy()!.organization)
    : undefined
}

/**
 * A launch's environment with the policy's variables set last, over the
 * person's own: the variables that the policy pins for the CLI, and the
 * switches that turn agent telemetry off when the policy says so.
 */
export function withPolicyAgentEnv<E extends Record<string, string | undefined>>(cli: string, env: E): E {
  const pinned = policyAgentEnv(machinePolicy(), cli)
  return Object.keys(pinned).length === 0 ? env : { ...env, ...pinned }
}

/**
 * A terminal launch's permission setting, held to the policy's cap. The
 * setting is a preset or one of the CLI's own modes, and a mode is judged by
 * the level that the CLI's manifest gives it. A mode with no level that the
 * cap can compare starts at the strictest level, as `none` does.
 */
export function capTerminalPermissionSetting(
  setting: CliPermissionSetting,
  manifest: PluginManifest | undefined,
): CliPermissionSetting {
  const cap = policyPermissionCap(machinePolicy())
  if (!cap) return setting
  const preset = parseCliPermissionPreset(setting)
  if (preset) return capPermissionPreset(machinePolicy(), preset)
  const level =
    manifest && Object.hasOwn(manifest.permissionPresets, setting)
      ? manifest.permissionPresets[setting]?.level
      : undefined
  const rank = (value: string | undefined): number => POLICY_PERMISSION_CAPS.indexOf(value as PolicyPermissionCap)
  if (rank(level) === -1) return STRICTEST_PERMISSION_LEVEL
  return rank(level) > rank(cap) ? cap : setting
}

/**
 * Why a terminal launch does not start at the level that the cap gave it, in
 * words, or null when it may. A CLI whose manifest declares no such level gets
 * no flag for it, and would start by its own rules, which may be looser than
 * the cap. `setting` is the one that `capTerminalPermissionSetting` returned.
 */
export function terminalCapRefusal(setting: CliPermissionSetting, manifest: PluginManifest | undefined): string | null {
  const policy = machinePolicy()
  const cap = policyPermissionCap(policy)
  // Under Bypass nothing that a CLI does by its own rules is above the cap.
  if (!policy || !cap || cap === 'bypass' || !manifest) return null
  if (Object.hasOwn(manifest.permissionPresets, setting)) return null
  return copy.main.agentPolicy.terminalCannotBeHeldToTheCap(policy.organization, manifest.displayName)
}

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentConfigDir, localAgentConfigContext, type AgentConfigContext } from '../server/platform/agent-config-dirs'
import { machinePolicy } from '../server/policy/machine-policy'
import { copy } from '../shared/copy'
import { policyAsksFirst } from './agent-policy'

// Grok under the managed policy's permission cap (docs/managed-policy.md).
//
// Grok also reads the person's Claude Code settings. When those skip every
// permission question, Grok adds a rule that allows every tool, whatever mode
// it was started in. No flag or variable of Grok's leaves those settings out:
// its GROK_CONFIG overlay does not reach this one. What does is a setting in
// its own config.toml, which its documentation describes. BuildDog does not
// write that into the person's configuration. It does not start Grok, and says
// what to add. Measured on 1.0.116 on 2026-12-31.

/** Why Grok does not start under a cap, in words, or null when it may. */
export function grokCapRefusal(context: AgentConfigContext = localAgentConfigContext()): string | null {
  if (!policyAsksFirst()) return null
  const config = join(agentConfigDir('grok', context), 'config.toml')
  if (leavesClaudeSettingsOut(read(config))) return null
  // agent-config-dir-allow: Grok reads the person's own folder, wherever Claude Code's is.
  const folder = join(context.home, '.claude')
  const file = ['settings.json', 'settings.local.json']
    .map((name) => join(folder, name))
    .find((path) => skipsEveryQuestion(read(path)))
  return file ? copy.main.agentPolicy.grokReadsClaudeBypass(machinePolicy()!.organization, file, config) : null
}

/** The same for a chat, which runs with `env`. */
export function grokChatRefusal(
  env: Readonly<Record<string, string | undefined>>,
  setup: AgentConfigContext['setup'],
): string | null {
  return grokCapRefusal(localAgentConfigContext(env.HOME ?? homedir(), env, setup))
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    // Grok goes on without a file that is not there or that it cannot read.
    return ''
  }
}

function leavesClaudeSettingsOut(toml: string): boolean {
  const table = /^\s*\[\s*claude_compat\s*\]([^[]*)/mu.exec(toml)?.[1] ?? ''
  return /^\s*imported\s*=\s*true\b/mu.test(table)
}

function skipsEveryQuestion(json: string): boolean {
  try {
    const settings = JSON.parse(json) as { defaultMode?: unknown; permissions?: { defaultMode?: unknown } } | null
    return (settings?.permissions?.defaultMode ?? settings?.defaultMode) === 'bypassPermissions'
  } catch {
    return false
  }
}

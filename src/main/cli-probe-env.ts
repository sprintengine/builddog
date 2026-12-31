import { opencodeProjectEnv } from './opencode-cap'
import { machinePolicy } from '../server/policy/machine-policy'
import { policyAgentEnv } from '../shared/policy/policy-limits'

// What the app sets for a CLI it starts in the background, for a check the
// person never asked for: `--version` detection, `grok models`, the handshake
// that lists `/` commands.
//
// Grok checks for a newer version of itself, and installs it, every time it
// starts, unless GROK_DISABLE_AUTOUPDATER is set. Started by a check, that
// update would run unseen, open npm's console window on Windows, and race the
// CLI's own Update action. A chat the person starts, and `grok update`, keep
// the person's environment, so Grok updates there as it is configured to.
const PROBE_ENV: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  grok: { GROK_DISABLE_AUTOUPDATER: '1' },
  // Antigravity may update itself the same way, and this asks it not to. Its
  // chats set it too (ACP_PROFILES), since an update would replace the
  // program that a chat's child is running.
  antigravity: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
}

/**
 * The variables a background check of `cli` sets on top of the environment it
 * runs with; empty for most CLIs. A managed policy's variables for the CLI
 * (agent-policy.ts) are added last, so that a check runs the way a launch does.
 */
export function cliProbeEnv(cli: string): Readonly<Record<string, string>> {
  // A project's plugin runs its code as OpenCode opens the project, in a check too.
  const own = cli === 'opencode' ? opencodeProjectEnv() : Object.hasOwn(PROBE_ENV, cli) ? PROBE_ENV[cli] : {}
  const pinned = policyAgentEnv(machinePolicy(), cli)
  return Object.keys(pinned).length === 0 ? own : { ...own, ...pinned }
}

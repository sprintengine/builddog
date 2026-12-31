import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installedStudioPlatform } from '../server/platform/platform'
import { machinePolicy } from '../server/policy/machine-policy'
import { policyAgentEnv } from '../shared/policy/policy-limits'

// The managed policy's variables for Claude Code (docs/managed-policy.md), in
// the settings that rank above the person's.
//
// Claude Code reads `env` from its settings files and lays it over the
// environment that it was started with. So a variable that is only in that
// environment loses to the same one in the person's `settings.json`. What
// `--settings` names ranks above every file of the person's and the project's,
// so the variables go there as well. Measured on 2.1.358 on 2026-12-31, with
// an endpoint, the Bedrock switch and the telemetry switches.
//
// `--settings` takes a document or the path of one. The variables can hold a
// key, and other users of a machine can read a command line, so they always go
// in a file that only this user can read. Every version that knows the flag
// takes a path, and one that does not know it ends at once.

const FOLDER = 'agent-policy-settings'
/** Files that no launch has used for this long are left from an older policy. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000

/** `settings` with the policy's variables for `cli` in its `env`, or null when the policy pins none. */
export function withPinnedVariables(
  cli: string,
  settings: Record<string, unknown> = {},
): Record<string, unknown> | null {
  const pinned = policyAgentEnv(machinePolicy(), cli)
  if (Object.keys(pinned).length === 0) return null
  return { ...settings, env: { ...(settings.env as Record<string, string> | undefined), ...pinned } }
}

/**
 * The path of a private file with `document`. It is named by what it holds, so
 * every launch with the same settings shares one, and a session that is
 * running never finds its file changed.
 */
export function privateSettingsFile(document: string): string {
  return privateLaunchFile(settingsFileName(document), document)
}

/** Writes a file that only this user can read, for a start whose variables must not be on a command line. */
export function privateLaunchFile(name: string, document: string): string {
  const folder = join(installedStudioPlatform()?.paths.dataDir() ?? tmpdir(), FOLDER)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, name)
  const next = `${path}.${process.pid}.tmp`
  writeFileSync(next, document, { encoding: 'utf8', mode: 0o600 })
  renameSync(next, path)
  for (const name of readdirSync(folder)) {
    const old = join(folder, name)
    try {
      if (Date.now() - statSync(old).mtimeMs > KEPT_FOR_MS) rmSync(old)
    } catch {
      // Another launch has just replaced or removed it.
    }
  }
  return path
}

export function settingsFileName(document: string): string {
  return `claude-${createHash('sha256').update(document).digest('hex').slice(0, 24)}.json`
}

/** The Agent SDK's `settings` option for a start of Claude Code: a file when the policy pins variables, else `settings`. */
export function claudeSettingsOption<T extends Record<string, unknown>>(settings?: T): { settings?: T | string } {
  const pinned = withPinnedVariables('claude-code', settings)
  if (pinned) return { settings: privateSettingsFile(JSON.stringify(pinned)) }
  return settings ? { settings } : {}
}

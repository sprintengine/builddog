import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'

/**
 * A file or folder that the build ships under `resources` (`hooks`,
 * `automation`, `icon.png`), across packaged and dev layouts, or null when it
 * did not ship. A packaged build has only its resources folder, where
 * electron-builder's `extraResources` land.
 */
export function getBundledResourcePath(...segments: string[]): string | null {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, ...segments)]
    : [
        join(process.cwd(), 'resources', ...segments),
        join(app.getAppPath(), 'resources', ...segments),
        join(__dirname, '..', '..', 'resources', ...segments),
        join(__dirname, '..', '..', '..', 'resources', ...segments),
      ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

// Every command-hook registration shares one stdin-filter reporter; plugin-file
// registrations name their own bundled template (e.g. OpenCode's in-process
// plugin, rewritten to .js on install).
export function getBundledAgentStateReporterPath(): string | null {
  return getBundledResourcePath('hooks', 'builddog-agent-state.mjs')
}

// The status-line forwarder, shipped by the same `resources/hooks` entry. Only
// the Claude-family specs that declare `statusLine: true` install it.
export function getBundledStatusLineForwarderPath(): string | null {
  return getBundledResourcePath('hooks', 'builddog-status-line.mjs')
}

// The app's own plugin marketplace. Null when it did not ship, which the
// service reports rather than installing an empty plugin into every workspace.
export function getBundledStudioPluginRoot(): string | null {
  return getBundledResourcePath('studio-plugin')
}

// The template name comes from a plugin manifest; constrain it to a bare
// filename so a hostile manifest cannot path-traverse out of resources/hooks.
export function getBundledAgentStateReporterTemplatePath(template: string): string | null {
  if (!template || template.includes('/') || template.includes('\\') || template.includes('..')) return null
  return getBundledResourcePath('hooks', template)
}

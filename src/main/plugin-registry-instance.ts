import { existsSync } from 'fs'
import { join } from 'path'

import type {
  ConversationProviderListEntry,
  LoadedConversationProvider,
  LoadedPlugin,
  PluginManifest,
  PluginRegistryListEntry,
} from '../shared/plugin-manifest'
import {
  createPluginRegistry,
  type PluginRegistry,
  type PluginRegistryOptions,
  type PluginRegistryLoadReport,
} from './plugin-registry'
import { studioPlatform } from '../server/platform/platform'
import { customAgentPlugin, customAgentProvider, customAgentStore } from '../server/custom-agents/custom-agent-store'

// Lazy-initialized singleton plugin registry for the main process. The launch
// path needs synchronous access to plugin manifests; this module loads the
// bundled ones once on first use from the appropriate bundled-resource
// location.

let registry: PluginRegistry | null = null

// The platform is read when the registry is first wanted, never at import, so
// a test that never reaches `ensureRegistry()` needs no platform.
function resolveBundledPluginRoot(): string {
  const paths = studioPlatform().paths
  const resourcesDir = paths.resourcesDir()
  if (paths.isPackaged() && resourcesDir) {
    const packaged = join(resourcesDir, 'plugins')
    if (existsSync(packaged)) return packaged
  }

  const appRoot = paths.appRoot()
  const candidates = [
    join(process.cwd(), 'resources', 'plugins'),
    ...(appRoot ? [join(appRoot, 'resources', 'plugins')] : []),
    join(__dirname, '..', '..', 'resources', 'plugins'),
    join(__dirname, '..', '..', '..', 'resources', 'plugins'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]
}

function ensureRegistry(): PluginRegistry {
  if (registry) return registry
  registry = createPluginRegistry(createAppPluginRegistryOptions(resolveBundledPluginRoot()))
  registry.loadSync()
  return registry
}

export function createAppPluginRegistryOptions(
  bundledRoot: string = resolveBundledPluginRoot(),
): PluginRegistryOptions {
  return {
    bundledRoot,
    custom: () => {
      const agents = customAgentStore().list()
      return { plugins: agents.map(customAgentPlugin), providers: agents.map(customAgentProvider) }
    },
  }
}

export function getPluginRegistry(): PluginRegistry {
  return ensureRegistry()
}

export function getPluginById(id: string): LoadedPlugin | undefined {
  return ensureRegistry().get(id)
}

export function getPluginManifest(id: string): PluginManifest | undefined {
  return ensureRegistry().get(id)?.manifest
}

export function listPluginRegistryEntries(): PluginRegistryListEntry[] {
  return ensureRegistry().list()
}

export function listConversationProviderRegistryEntries(): ConversationProviderListEntry[] {
  return ensureRegistry().listConversationProviders()
}

export function getConversationProviderById(id: string): LoadedConversationProvider | undefined {
  return ensureRegistry().getConversationProvider(id)
}

// Test-only: lets unit tests substitute a registry built from a fixture root.
export function __setPluginRegistryForTest(custom: PluginRegistry, _report?: PluginRegistryLoadReport): void {
  registry = custom
}

export function __resetPluginRegistryForTest(): void {
  registry = null
}

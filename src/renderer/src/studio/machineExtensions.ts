import {
  studioGrantAllows,
  STUDIO_EXTENSION_HOST_CAPABILITY,
  type ThirdPartyModuleListResult,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import {
  environmentCommandId,
  holdEnvironmentStudio,
  type EnvironmentHold,
  type EnvironmentTarget,
} from './environmentStudio'
import { extensionCatalogueApiOver, type ExtensionCatalogueApi } from './extensionCatalogue'
import type { ExtensionsApi } from './extensions'
import { moduleLifecycleOver, type ModuleLifecycleClient } from './moduleLifecycle'

// The extensions of another machine that this window reaches: an SSH
// machine's server, a WSL distribution's, a container's or a paired
// desktop's. Settings ▸ Extensions manages them when the person picks that
// machine, and the approval question asks about the ones that wait there.
// Everything goes over the window's own connection to that machine
// (`holdEnvironmentStudio`), which stays open while this is held.
//
// What this window may do there is what that connection's grant allows: the
// owner's connection installs, approves, switches and removes, and any other
// connection only reads. Nothing here asks what kind of machine it is.

/** The settings calls that the declared settings form makes, on one machine. */
export type ExtensionSettingsApi = Pick<
  ExtensionsApi,
  'canChangeExtensionSettings' | 'extensionSettings' | 'onExtensionSettingsChanged' | 'setExtensionSetting'
>

export type MachineExtensions = {
  /** The machine, as the window names it. */
  readonly target: EnvironmentTarget
  /** Every extension installed there. */
  installed(): Promise<ThirdPartyModuleListResult>
  /** Whether each module there is switched on, by id. */
  switches(): Promise<Record<string, boolean>>
  /** Whether this window's grant there lets it change what runs: install, approve, switch and remove. */
  manages(): Promise<boolean>
  /** Hear that what is installed there changed, and that the connection opened again. Returns the unsubscriber. */
  onChanged(listener: () => void): () => void
  readonly lifecycle: ModuleLifecycleClient
  readonly settings: ExtensionSettingsApi
  readonly catalogue: ExtensionCatalogueApi
  /** Done with it: the connection closes once nothing else holds it. */
  release(): void
}

/** Hold the window's connection to a machine for its extensions, until released. */
export function holdMachineExtensions(
  target: EnvironmentTarget,
  hold: (target: EnvironmentTarget) => EnvironmentHold = holdEnvironmentStudio,
): MachineExtensions {
  const held = hold(target)
  const client = async (): Promise<StudioClient> => {
    const connected = await held.client
    if (!connected.supports(STUDIO_EXTENSION_HOST_CAPABILITY))
      throw new Error(copy.studio.machineExtensions.runsNoExtensions(target.name))
    return connected
  }
  const settings: ExtensionSettingsApi = {
    canChangeExtensionSettings: async () => studioGrantAllows((await client()).grant, 'extension.setSetting'),
    extensionSettings: async (moduleId) => (await (await client()).request('extension.settings', { moduleId })).values,
    onExtensionSettingsChanged: (listener) => {
      let stop: (() => void) | null = null
      let ended = false
      void client().then(
        (connected) => {
          if (ended) return
          stop = connected.subscribe(
            'extension.settingsChanged',
            {},
            { onPayload: (payload) => listener(payload.moduleId) },
          )
        },
        () => undefined,
      )
      // What changed while the connection was away is not known: read every one again.
      const unwatch = held.onState((state) => {
        if (state === 'open') listener(null)
      })
      return () => {
        ended = true
        stop?.()
        unwatch()
      }
    },
    setExtensionSetting: async (input) => {
      try {
        return await (await client()).request('extension.setSetting', { ...input, commandId: environmentCommandId() })
      } catch (error) {
        return { ok: false, message: errorMessage(error) }
      }
    },
  }
  return {
    target,
    installed: async () => (await client()).request('extension.installed', {}),
    switches: async () => {
      const { modules } = await (await client()).request('extension.list', {})
      return Object.fromEntries(modules.map((module) => [module.id, module.enabled]))
    },
    manages: async () => studioGrantAllows((await client()).grant, 'extension.approve'),
    onChanged(listener) {
      let stop: (() => void) | null = null
      let ended = false
      void client().then(
        (connected) => {
          if (ended) return
          stop = connected.subscribe('extension.changed', {}, { onPayload: () => listener() })
        },
        () => undefined,
      )
      // A change carries nothing, and one made while the connection was away is never pushed: read again.
      const unwatch = held.onState((state) => {
        if (state === 'open') listener()
      })
      return () => {
        ended = true
        stop?.()
        unwatch()
      }
    },
    lifecycle: moduleLifecycleOver(client),
    settings,
    catalogue: extensionCatalogueApiOver(client),
    release: () => held.release(),
  }
}

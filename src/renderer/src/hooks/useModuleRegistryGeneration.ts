import { useEffect, useState } from 'react'

import { onThirdPartyRendererModulesLoaded } from '../modules'

/**
 * A number that goes up when a batch of extensions lands or leaves: installed,
 * uninstalled, trust granted or revoked, or a slow load that finishes after the
 * first render. That changes what the module registry answers without changing
 * the enablement switches, so a memo that reads the registry takes this as a
 * dependency.
 */
export function useModuleRegistryGeneration(): number {
  const [generation, setGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setGeneration((n) => n + 1)), [])
  return generation
}

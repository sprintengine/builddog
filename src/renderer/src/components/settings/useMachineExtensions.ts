import { useEffect, useMemo, useState } from 'react'

import { environmentStatus } from '../../../../../packages/client-runtime/src/environments/environmentStatus'
import { orderEnvironmentsForPicking, type EnvironmentEntry } from '../../../../shared/environments'
import { useListedMachines } from '../../hooks/useEnvironments'
import { environmentStudioAvailable, WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { holdMachineExtensions, type MachineExtensions } from '../../studio/machineExtensions'

// Which machine's extensions Settings ▸ Extensions shows: this computer's,
// or another machine's that this window reaches (machineExtensions.ts). A
// window that reaches no other machine (a browser tab) shows only its own.

/** Every machine the page may show, in the order that every machine picker lists them. */
export function useExtensionsMachines(): EnvironmentEntry[] {
  const environments = useListedMachines()
  return useMemo(() => (environmentStudioAvailable() ? orderEnvironmentsForPicking(environments) : []), [environments])
}

/** Why a machine cannot be shown now: it is not answering, refuses this computer or speaks another protocol. */
export function extensionsMachineReason(entry: EnvironmentEntry): string | null {
  const status = environmentStatus(entry)
  return status.kind === 'offline' || status.kind === 'signed-out' || status.kind === 'incompatible'
    ? status.words
    : null
}

/** Another machine's extensions, held while it is shown; null for the window's own Studio. */
export function useMachineExtensions(target: EnvironmentTarget | null): MachineExtensions | null {
  const [held, setHeld] = useState<MachineExtensions | null>(null)
  const route = target && target.route !== WINDOW_STUDIO_ROUTE ? target.route : null
  const name = target?.name ?? null
  useEffect(() => {
    if (route === null || name === null) {
      setHeld(null)
      return
    }
    const machine = holdMachineExtensions({ route, name })
    setHeld(machine)
    return () => machine.release()
  }, [route, name])
  // The one held for a machine the page has just left is never handed on.
  return held && held.target.route === route ? held : null
}

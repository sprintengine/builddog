import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { readAuxWindowBounds } from './auxWindowPlacement'

/** A synced setup to compare: on the machine whose sync it is (`target`), against a paired machine. */
export type SetupCompareRequest = { target: EnvironmentTarget; item: string; machineName: string }

export function parseSetupCompareRequest(raw: string): SetupCompareRequest | null {
  try {
    const value = JSON.parse(raw) as Partial<SetupCompareRequest>
    return value &&
      typeof value.target?.route === 'string' &&
      typeof value.target.name === 'string' &&
      typeof value.item === 'string' &&
      typeof value.machineName === 'string'
      ? {
          target: { route: value.target.route, name: value.target.name },
          item: value.item,
          machineName: value.machineName,
        }
      : null
  } catch {
    return null
  }
}

/** Open the app's diff window on a setup and the same setup on a paired machine. */
export async function openSetupCompareWindow(request: SetupCompareRequest): Promise<void> {
  await window.api.openAuxWindow({
    kind: 'diff',
    singletonKey: 'agent-sync-compare',
    params: { setupCompare: JSON.stringify(request) },
    bounds: readAuxWindowBounds('diff'),
  })
}

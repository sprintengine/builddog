import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { ENVIRONMENT_CHANNELS } from '../../shared/environments'
import { subscribe } from './subscribe'

// The machines this desktop knows, one list for every surface.
export const environmentsApi = {
  environmentsList: () => ipc.invoke(ENVIRONMENT_CHANNELS.list),
  environmentsRetry: (route) => ipc.invoke(ENVIRONMENT_CHANNELS.retry, { route }),
  environmentsTicket: (route) => ipc.invoke(ENVIRONMENT_CHANNELS.ticket, { route }),
  onEnvironmentsChanged: (cb) => subscribe(ENVIRONMENT_CHANNELS.changed, () => cb()),
} satisfies Partial<ElectronApi>

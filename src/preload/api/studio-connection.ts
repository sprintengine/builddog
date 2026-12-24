import { ipc, type RendererIpc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { STUDIO_WINDOW_TICKET_CHANNEL } from '../../shared/studio-connection'

// This window's way to its Studio: a ticket from main for each connection,
// which the page's client opens as a WebSocket to the server's window
// listener. Nothing the page holds outlives the connection it is for.
export function createStudioConnectionApi(renderer: Pick<RendererIpc, 'invoke'>) {
  return {
    studioWindowTicket: () => renderer.invoke(STUDIO_WINDOW_TICKET_CHANNEL),
  } satisfies Partial<ElectronApi>
}

export const studioConnectionApi = createStudioConnectionApi(ipc)

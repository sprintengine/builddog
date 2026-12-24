import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

// Diff tours' passthrough: the Diff viewer reads and plays a tour, reports what
// it is showing, and sends the owner's questions; the workspace window docks a
// tour's tab when main asks.
export const toursApi = {
  tourList: (workspaceId) => ipc.invoke('tours:list', workspaceId),
  tourRead: (workspaceId, tourId) => ipc.invoke('tours:read', workspaceId, tourId),
  tourReportPlayback: (workspaceId, tourId, playback) => ipc.invoke('tours:playback', workspaceId, tourId, playback),
  tourAsk: (workspaceId, tourId, stepId, question) => ipc.invoke('tours:ask', workspaceId, tourId, stepId, question),
  tourCancelAsk: (workspaceId, tourId, askId) => ipc.invoke('tours:cancel-ask', workspaceId, tourId, askId),
  tourAskNewAgent: (workspaceId, tourId, stepId, question) =>
    ipc.invoke('tours:ask-new-agent', workspaceId, tourId, stepId, question),
  tourAcknowledgeReveal: (requestId) => ipc.send('tours:reveal-ack', requestId),
  tourAnswerGoto: (answer) => ipc.send('tours:goto-answer', answer),
  onTourChanged: (cb) => subscribe('tours:changed', cb),
  onTourRevealRequest: (cb) => subscribe('tours:reveal-request', cb),
  onTourGotoRequest: (cb) => subscribe('tours:goto-request', cb),
} satisfies Partial<ElectronApi>

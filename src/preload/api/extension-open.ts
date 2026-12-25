import { ipc } from '../ipc-router'
import { EXTENSION_OPEN_ACK_CHANNEL, EXTENSION_OPEN_REQUEST_CHANNEL } from '../../shared/extension-open-ipc'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

// `extension.open`'s window half (src/main/extension-open-broker.ts): asks in,
// answers out. Every answer is attributed by main to the window that sent it.
export const extensionOpenApi = {
  onExtensionOpenRequest: (cb) => subscribe(EXTENSION_OPEN_REQUEST_CHANNEL, cb),
  ackExtensionOpen: (ack) => ipc.send(EXTENSION_OPEN_ACK_CHANNEL, ack),
} satisfies Partial<ElectronApi>

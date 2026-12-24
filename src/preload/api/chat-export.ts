import { ipc } from '../ipc-router'
import { CHAT_EXPORT_CHANNEL } from '../../shared/chat-export'
import type { ElectronApi } from '../../shared/electron-api'

export const chatExportApi = {
  saveChatExport: (input) => ipc.invoke(CHAT_EXPORT_CHANNEL, input),
} satisfies Partial<ElectronApi>

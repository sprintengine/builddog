import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'

export const clipboardApi = {
  clipboardReadText: () => ipc.invoke('clipboard:read-text'),
  clipboardWriteText: (text) => ipc.invoke('clipboard:write-text', text),
  clipboardWriteRich: ({ text, html }) => ipc.invoke('clipboard:write-rich', { text, html }),
  clipboardWriteImage: ({ pngBase64, text, html }) => ipc.invoke('clipboard:write-image', { pngBase64, text, html }),
} satisfies Partial<ElectronApi>

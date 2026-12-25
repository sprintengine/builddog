import { webUtils } from 'electron'
import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'

export const filesystemApi = {
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file as File)
    } catch {
      return ''
    }
  },
  // The path is read here, off the person's own `File`, and only then told to
  // main: a renderer cannot hand main a path of its choosing to open later.
  attachFile: (file) => {
    let path = ''
    try {
      path = webUtils.getPathForFile(file as File)
    } catch {
      return ''
    }
    if (path) void ipc.invoke('attached-files:register', path).catch(() => undefined)
    return path
  },
  attachPastedText: (text) => ipc.invoke('attached-files:paste-text', text),
  previewAttachedFile: (path) => ipc.invoke('attached-files:preview', path),
  openAttachedFile: (path) => ipc.invoke('attached-files:open', path),
  readAttachedFile: (path) => ipc.invoke('attached-files:read', path),
  // A desktop window reads a dropped file's own path; only a browser uploads.
  uploadFiles: async () => {
    // not-copy: only desktop code that wrongly calls the web client's upload can raise this
    throw new Error('Uploading is the web client’s; a desktop window reads a dropped file by its path.')
  },
  logDiagnostic: (input) => ipc.invoke('diagnostics:log', input),
  openDiagnosticsLogsFolder: () => ipc.invoke('diagnostics:open-logs-folder'),
  diagnosticsGetProcessMetrics: () => ipc.invoke('diagnostics:get-process-metrics'),
  diagnosticsOpenWindow: () => ipc.invoke('diagnostics:open-window'),
  openImageAttachment: (input) => ipc.invoke('fs:open-image-attachment', input),
  showItemInFolder: (targetPath) => ipc.invoke('fs:show-item-in-folder', targetPath),
  startFileDrag: (paths) => ipc.invoke('fs:start-drag', paths),
  openHtmlFileInBrowser: (targetPath) => ipc.invoke('fs:open-html-file-in-browser', targetPath),
  listFolderOpenTargets: () => ipc.invoke('fs:folder-open-targets'),
  openFolderInTarget: (request) => ipc.invoke('fs:open-folder-in-target', request),
  openDir: (options) => ipc.invoke('fs:dialog:opendir', options),
  openProjectIconFile: (options) => ipc.invoke('fs:dialog:open-project-icon', options),
  openFileDialog: (options) => ipc.invoke('fs:dialog:open-file', options),
  showMenubarMenu: (menuId, position) => ipc.invoke('app:show-menubar-menu', menuId, position),
} satisfies Partial<ElectronApi>

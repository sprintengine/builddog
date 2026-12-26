import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, Notification, shell, webContents } from 'electron'
import type { IpcMain, WebContents } from 'electron'
import { registerAppearanceIpc } from './ipc/appearance-ipc'
import { registerBackgroundModeIpc } from './ipc/background-mode-ipc'
import { registerWorkingChatsIpc } from './ipc/working-chats-ipc'
import { registerUnsavedFilesIpc } from './unsaved-files'
import { registerQuitConfirmationIpc } from './ipc/quit-confirmation-ipc'
import { registerAgentNotificationsIpc } from './ipc/agent-notifications-ipc'
import { sendTestBanner } from './agent-notifications'
import { registerAgentBrowserToolsIpc } from './ipc/agent-browser-tools-ipc'
import { registerBrowserTabAutoCloseIpc } from './ipc/browser-tab-auto-close-ipc'
import { registerKeepAwakeIpc } from './ipc/keep-awake-ipc'
import {
  registerStudioWindowTicketIpc,
  webContentsIdOfWindowKey,
  type StudioWindowTicketIssuer,
} from './ipc/studio-window-ticket-ipc'
import { registerAppMenuIpc } from './app-menu'
import { registerClipboardIpc } from './ipc/clipboard-ipc'
import { registerChatExportIpc } from './ipc/chat-export-ipc'
import { getPluginRegistry } from './plugin-registry-instance'
import { registerDiagnosticsIpc } from './ipc/diagnostics-ipc'
import {
  createTailnetFileUploads,
  isMovedFile,
  TAILNET_UPLOADS_DIRNAME,
} from './automation/tailnet/tailnet-file-uploads'
import { registerAttachedFilesIpc } from './ipc/attached-files-ipc'
import { createAttachedFileRegistry, createAttachedFiles, createAttachedFileThumbnails } from './attached-files'
import { registerFilesystemShellIpc } from './ipc/filesystem-shell-ipc'
import { createFolderOpenIpcDependencies, registerFolderOpenIpc } from './ipc/folder-open-ipc'
import { registerGitShellIpc } from './ipc/git-shell-ipc'
import { registerMenuDialogIpc } from './ipc/menu-dialog-ipc'
import { registerThirdPartyModuleIpc } from './ipc/third-party-module-ipc'
import { registerExtensionFrameIpc, stagedExtensionFrames } from './extension-frames/extension-frame-shell'
import { registerUpdateIpc } from './ipc/update-ipc'
import { registerWindowIpc } from './ipc/window-ipc'
import { registerPanePopOutIpc } from './ipc/pane-popout-ipc'
import { registerBrowserIpc } from './ipc/browser-ipc'

import { registerEditorRevealIpc } from './ipc/editor-reveal-ipc'
import { registerExtensionOpenIpc } from './ipc/extension-open-ipc'
import { registerToursIpc } from './ipc/tours-ipc'
import {
  confirmWorkspaceWindowClose,
  createDiagnosticsWindow,
  createMainWindow,
  isAuxWindow,
  isWorkspaceWindowWebContents,
  openAuxWindow,
  openPanePopOutWindow,
  appWindowKindOf,
} from './window-factory'
import type { AppServices } from './app-services'
import { createFilesystemReadHandlers } from './filesystem-read'
import { openDiagnosticsLogsFolder } from './diagnostics-folder'
import { writeDiagnosticLog } from './diagnostics-service'

export type CoreIpcOptions = {
  /** The Studio server, in a process of its own: it mints the tickets a window's connection to it presents. */
  server: {
    windowTickets: StudioWindowTicketIssuer
  }
}

export function registerCoreIpc(
  ipcMain: IpcMain,
  services: AppServices,
  diagnosticsEnabled: boolean,
  options: CoreIpcOptions,
): void {
  registerWindowIpc(ipcMain, {
    createWorkspaceWindow: ({ windowId, bounds, isMaximized }) => {
      createMainWindow({ diagnosticsEnabled, windowId, bounds, isMaximized })
    },
    confirmWindowClose: confirmWorkspaceWindowClose,
    openAuxWindow,
    isAuxWindow,
    describeWindow: appWindowKindOf,
  })
  const panePopOuts = registerPanePopOutIpc(ipcMain, {
    openWindow: openPanePopOutWindow,
    isWorkspaceWindow: isWorkspaceWindowWebContents,
    windowOf: (contents) => BrowserWindow.fromWebContents(contents),
  })
  registerBrowserIpc(ipcMain, services.browserManager, services.browserRecorder)
  // An answer is heard from the window that sent it, never a name the message
  // carries, and only from a workspace window, since only one shows a workspace.
  const answeringWindow = (event: { sender: WebContents }): BrowserWindow | null =>
    isWorkspaceWindowWebContents(event.sender) ? BrowserWindow.fromWebContents(event.sender) : null
  registerEditorRevealIpc(ipcMain, services.editorRevealBroker, { senderId: answeringWindow })
  registerExtensionOpenIpc(ipcMain, services.extensionOpenBroker, { senderId: answeringWindow })
  registerToursIpc(ipcMain, services.tourService)
  // A window's tickets come from the server that holds the chats.
  registerStudioWindowTicketIpc(ipcMain, options.server.windowTickets)
  registerAppMenuIpc(ipcMain)
  registerClipboardIpc(ipcMain)
  // Export chat (a chat tab's menu): the chat read by the window from its
  // Studio, written or copied here, where the window and its dialogs are.
  registerChatExportIpc(ipcMain, {
    run: async (input, sender) => {
      const { exportChat } = await import('./chat-export/chat-export-electron')
      return exportChat(input, {
        sender,
        cliDisplayName: (cli) =>
          getPluginRegistry()
            .loaded()
            .find((plugin) => plugin.manifest.id === cli)?.manifest.displayName ?? null,
      })
    },
  })
  // Revealing a file and opening one in another app stay this computer's
  // (shell channels); reading and changing files is the Studio protocol's.
  const filesystemReadHandlers = createFilesystemReadHandlers({ opener: shell })
  registerFilesystemShellIpc(ipcMain, filesystemReadHandlers)
  // The file-manager target of the open-in-editor control is the same reveal the
  // rest of the app already uses, so it is handed the very same handler.
  // On plain `ipcMain`: a folder on an SSH machine is opened by an editor here
  // over its own SSH, so the handler reads the machine path itself
  // (folder-open-ipc.ts) and never hands it to this computer's disk.
  registerFolderOpenIpc(
    ipcMain,
    createFolderOpenIpcDependencies(filesystemReadHandlers.showItemInFolder, {
      openExternal: (url) => shell.openExternal(url),
      sshDestination: (id) =>
        services.ssh.environments.list().find((machine) => machine.id === id)?.destination ?? null,
    }),
  )
  registerDiagnosticsIpc(ipcMain, {
    writeDiagnosticLog,
    openDiagnosticsLogsFolder,
    openDiagnosticsWindow: () => {
      createDiagnosticsWindow()
    },
    listProcessRoots: () => services.processes.lastRoots(),
  })
  registerUpdateIpc(ipcMain, { updateService: services.updateService })
  // A file attached to a message by path opens in its default app, and only
  // one the person attached here; on plain `ipcMain`, as it is this computer's.
  const attachedFileRegistry = createAttachedFileRegistry({ resolveUserDataDir: () => app.getPath('userData') })
  // Its writes wait a moment so a drop of many files is one; one still
  // waiting is written as the app goes.
  app.on('will-quit', () => attachedFileRegistry.flush())
  const uploadsRoot = join(app.getPath('userData'), TAILNET_UPLOADS_DIRNAME)
  const pastedText = createTailnetFileUploads({ root: uploadsRoot })
  registerAttachedFilesIpc(
    ipcMain,
    createAttachedFiles({
      registry: {
        ...attachedFileRegistry,
        // One that came with a chat was attached on the machine that the chat came from.
        has: (path) => attachedFileRegistry.has(path) || isMovedFile(uploadsRoot, path),
      },
      placeFile: (name) => pastedText.place('this-computer', name),
      thumbnails: createAttachedFileThumbnails({
        platform: process.platform,
        createThumbnail: (path, size) => nativeImage.createThumbnailFromPath(path, size),
      }),
      platform: process.platform,
      openPath: (path) => shell.openPath(path),
    }),
  )
  // Saving a patch through this computer's save dialog stays a shell channel;
  // reading and running git is the Studio protocol's.
  registerGitShellIpc(ipcMain)
  registerMenuDialogIpc(ipcMain)
  registerAppearanceIpc(ipcMain)
  registerBackgroundModeIpc(ipcMain, services.backgroundModeStore)
  registerWorkingChatsIpc(ipcMain, services.workingChats)
  registerQuitConfirmationIpc(ipcMain, services.quitConfirmationStore)
  registerUnsavedFilesIpc(ipcMain)
  registerAgentNotificationsIpc(
    ipcMain,
    services.agentNotificationsStore,
    services.finishedTurnNotificationsStore,
    sendTestBanner({ supported: () => Notification.isSupported(), make: (content) => new Notification(content) }),
  )
  registerAgentBrowserToolsIpc(ipcMain, services.agentBrowserToolsStore, () => {
    void services.desktopShell?.refreshToolsets()
  })
  registerKeepAwakeIpc(ipcMain, services.keepAwakeStore, () => services.agentKeepAwake.refresh())
  registerBrowserTabAutoCloseIpc(ipcMain, services.browserTabAutoClose)
  // Showing an installed extension's folder in this computer's file manager.
  registerThirdPartyModuleIpc(ipcMain)
  // A window stages the frame documents its extensions' surfaces are drawn in.
  registerExtensionFrameIpc(ipcMain, stagedExtensionFrames)

  // Terminals are served over the Studio protocol (src/server/terminals/),
  // and a pane terminal moves between windows by re-attaching: the last
  // attach takes the pty's output. A pop-out's attach that crossed the
  // owner's taking the tab back must not be the last word: the server asks
  // the shell, which knows the pop-outs (SHELL_METHODS.terminalMayAttach).
  services.setTerminalAttachGuard((windowKey, sessionId) => {
    const id = webContentsIdOfWindowKey(windowKey)
    const contents = id === null ? undefined : webContents.fromId(id)
    return contents ? panePopOuts.mayAttachTerminal(contents, sessionId) : true
  })
}

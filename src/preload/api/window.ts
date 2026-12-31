import { webFrame } from 'electron'
import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { EXTENSION_LINK_OPEN_CHANNEL, EXTENSION_LINK_READY_CHANNEL } from '../../shared/extension-install-link'
import { subscribeToChatLinks } from './chat-link-subscription'
import { subscribe } from './subscribe'

export const windowApi = {
  windowMinimize: () => ipc.invoke('window:minimize'),
  windowToggleMaximize: () => ipc.invoke('window:toggle-maximize'),
  windowClose: () => ipc.invoke('window:close'),
  getWindowState: () => ipc.invoke('window:get-state'),
  getWindowPlacement: () => ipc.invoke('window:get-placement'),
  getWindowZoomFactor: () => webFrame.getZoomFactor(),
  windowFitFirstRunSetup: (setup) => ipc.invoke('window:fit-first-run-setup', setup),
  createWorkspaceWindow: (input) => ipc.invoke('window:create-workspace-window', input),
  openAuxWindow: (input) => ipc.invoke('window:open-aux-window', input),
  onAuxWindowRetarget: (cb) => subscribe('aux:retarget', cb),
  windowAtPoint: (point) => ipc.invoke('window:at-point', point),
  reportTabDropTarget: (active) => ipc.send('window:tab-drop-target', active === true),
  dockFileToWorkspace: (input) => ipc.invoke('window:dock-file', input),
  onDockFileToWorkspace: (cb) => subscribe('workspace:dock-file', cb),
  announcePathsRemoved: (paths) => ipc.invoke('window:paths-removed', paths),
  onPathsRemoved: (cb) => subscribe('workspace:paths-removed', cb),
  dockDiffToWorkspace: (input) => ipc.invoke('window:dock-diff', input),
  onDockDiffToWorkspace: (cb) => subscribe('workspace:dock-diff', cb),
  // Fire-and-forget on purpose: main is already waiting on this and has its own
  // timeout, so there is nothing for the acking window to await.
  ackDockDiffToWorkspace: (requestId) => ipc.send('window:dock-diff-ack', requestId),
  sendDiffToChat: (input) => ipc.invoke('window:diff-to-chat', input),
  onDiffToChat: (cb) => subscribe('workspace:diff-to-chat', cb),
  ackDiffToChat: (requestId, noRoom) => ipc.send('window:diff-to-chat-ack', requestId, noRoom),
  confirmWindowClose: () => ipc.invoke('window:confirm-close'),
  openExternal: (url) => ipc.invoke('window:open-external', url),
  onWindowStateChanged: (cb) => subscribe('window:state-changed', cb),
  onWindowHiddenChanged: (cb) => subscribe('window:hidden-changed', cb),
  onComputerWoke: (cb) => subscribe('window:computer-woke', () => cb()),
  onWindowPlacementChanged: (cb) => subscribe('window:placement-changed', cb),
  onWindowCloseRequested: (cb) => subscribe('window:close-requested', () => cb()),
  // The handshake with main, and the acknowledgement that lets main stop
  // holding a link, are in chat-link-subscription.ts.
  onChatLinkOpen: (cb) => subscribeToChatLinks(ipc, cb),
  // Listening first, then the word to main, which hands over a link that launched the app.
  onExtensionLinkOpen: (cb) => {
    const unsubscribe = subscribe(EXTENSION_LINK_OPEN_CHANNEL, cb)
    ipc.send(EXTENSION_LINK_READY_CHANNEL)
    return unsubscribe
  },
  panePopOutOpen: (input) => ipc.invoke('pane-popout:open', input),
  // Sends rather than invokes: the owner pushes on every change to the tabs it
  // has out, and nothing waits on main having relayed one.
  panePopOutPush: (popOutId, state) => ipc.send('pane-popout:push', { popOutId, state }),
  panePopOutFocus: (popOutId) => ipc.invoke('pane-popout:focus', { popOutId }),
  panePopOutClose: (popOutId) => ipc.invoke('pane-popout:close', { popOutId }),
  onPanePopOutAction: (cb) => subscribe('pane-popout:action', cb),
  onPanePopOutClosed: (cb) => subscribe('pane-popout:closed', cb),
  panePopOutGetState: (popOutId) => ipc.invoke('pane-popout:get-state', { popOutId }),
  onPanePopOutState: (cb) => subscribe('pane-popout:state', cb),
  panePopOutAct: (popOutId, action) => ipc.send('pane-popout:act', { popOutId, action }),
} satisfies Partial<ElectronApi>

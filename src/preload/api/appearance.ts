import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'

export const appearanceApi = {
  setColorScheme: (scheme) => ipc.invoke('appearance:set-color-scheme', scheme),
  setWindowMaterial: (material, canvasColor) => ipc.invoke('appearance:set-window-material', material, canvasColor),
  // Not an appearance setting, but the same one-way push contract: the
  // renderer owns the preference, main keeps a copy it can read with no
  // window open.
  setBackgroundMode: (enabled) => ipc.invoke('app:set-background-mode', enabled),
  // The other way round: main owns "Ask before quitting", because the quit
  // dialog's "Don't ask again" writes it, so Settings reads it back from main.
  getQuitConfirmation: () => ipc.invoke('app:get-quit-confirmation'),
  setQuitConfirmation: (enabled) => ipc.invoke('app:set-quit-confirmation', enabled),
  setUnsavedFiles: (names) => ipc.send('app:unsaved-files', names),
  getAgentBrowserTools: () => ipc.invoke('app:get-agent-browser-tools'),
  setAgentBrowserTools: (enabled) => ipc.invoke('app:set-agent-browser-tools', enabled),
  getAgentNotifications: () => ipc.invoke('app:get-agent-notifications'),
  setAgentNotifications: (mode) => ipc.invoke('app:set-agent-notifications', mode),
  testAgentNotification: () => ipc.invoke('app:test-agent-notification'),
  getFinishedTurnNotifications: () => ipc.invoke('app:get-finished-turn-notifications'),
  setFinishedTurnNotifications: (enabled) => ipc.invoke('app:set-finished-turn-notifications', enabled),
  // Main owns "Keep the computer awake while agents work" too: main holds
  // the blocker, with or without a window.
  getKeepAwake: () => ipc.invoke('app:get-keep-awake'),
  setKeepAwake: (enabled) => ipc.invoke('app:set-keep-awake', enabled),
  // And "Close browser tabs unused for": main closes them, with or without a window.
  getBrowserTabAutoClose: () => ipc.invoke('app:get-browser-tab-auto-close'),
  setBrowserTabAutoClose: (hours) => ipc.invoke('app:set-browser-tab-auto-close', hours),
} satisfies Partial<ElectronApi>

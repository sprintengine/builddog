import { create } from 'zustand'

import { clientSupports } from '../../clientCapabilities'
import { shouldShowFirstRunSetup } from '../../store/onboardingState'
import { getCurrentWorkspaceWindowIdForSlice } from '../../store/slices/workspacesSlice'
import {
  __workspaceStoreBackupRecoveryPromise,
  useWorkspaceStore,
  workspaceRegistryReady,
} from '../../store/workspaceStore'

// Whether first-run setup is showing, and how it starts and ends.
//
// Setup is a layer over the app in the main window (FirstRunSetupHost), not a
// window of its own. The app mounts underneath it as usual, so that ending
// setup is only taking the layer away.
//
// Opening setup records it as done at once (`markFirstRunSetupDone`). Leaving
// it in any way therefore counts as finishing it: the last step, skipping
// through, closing the window, or a crash. Nobody can be shown it twice by
// accident, and Settings → General runs it again on purpose.

type FirstRunSetupState = {
  open: boolean
  /** Counts the times that setup has handed the window back to the app. */
  handBacks: number
  /**
   * Whether the profile had no chats when setup opened. Only then does the
   * hand-back hide the chat list: someone who runs setup again keeps theirs.
   */
  firstRun: boolean
}

export const useFirstRunSetup = create<FirstRunSetupState>(() => ({ open: false, handBacks: 0, firstRun: false }))

function fitWindow(setup: boolean): Promise<void> {
  const api = typeof window === 'undefined' ? undefined : window.api
  if (typeof api?.windowFitFirstRunSetup !== 'function') return Promise.resolve()
  return api.windowFitFirstRunSetup(setup).catch(() => undefined)
}

/** Show setup. Records it as done, and sets the window to setup's size. */
export function openFirstRunSetup(): Promise<void> {
  if (useFirstRunSetup.getState().open) return Promise.resolve()
  const state = useWorkspaceStore.getState()
  state.markFirstRunSetupDone()
  useFirstRunSetup.setState({ open: true, firstRun: state.workspaces.length + state.chatViews.length === 0 })
  return fitWindow(true)
}

/**
 * Hand the window back to the app. The app opens on one new chat. On a first
 * run the chat list is hidden until that chat's first message is sent
 * (WorkspaceManager watches `handBacks`).
 */
export function leaveFirstRunSetup(): void {
  if (!useFirstRunSetup.getState().open) return
  useFirstRunSetup.setState((state) => ({ open: false, handBacks: state.handBacks + 1 }))
  void fitWindow(false)
}

// How long the window waits, under the launch plate, for main's list of chats
// before deciding. Past it, setup is not shown: a profile that cannot be seen
// to be empty is treated as one that is not.
const SETUP_DECISION_BUDGET_MS = 5000

function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ])
}

/**
 * Decide, before the window is first drawn, whether this launch opens on
 * setup, and if it does, open it. Awaited by the boot in main.tsx, so the
 * window is revealed at setup's size rather than resized in front of the
 * person. A profile that has been through setup pays nothing here.
 */
export async function prepareFirstRunSetup(): Promise<void> {
  const desktopPrimaryWindow =
    import.meta.env.STUDIO_CLIENT !== 'web' &&
    clientSupports('window-controls') &&
    getCurrentWorkspaceWindowIdForSlice() === 'primary'
  if (!desktopPrimaryWindow || useWorkspaceStore.getState().appSettings.firstRunSetupDone) return
  const known = await settledWithin(
    Promise.all([workspaceRegistryReady, __workspaceStoreBackupRecoveryPromise]),
    SETUP_DECISION_BUDGET_MS,
  )
  const state = useWorkspaceStore.getState()
  const show = shouldShowFirstRunSetup({
    firstRunSetupDone: state.appSettings.firstRunSetupDone,
    desktopPrimaryWindow,
    known,
    chatCount: state.workspaces.length + state.chatViews.length,
    projectCount: state.appSettings.recentWorkspaceFolders.length,
  })
  if (!show) return
  await Promise.all([import('./SetupSurface'), openFirstRunSetup()])
}

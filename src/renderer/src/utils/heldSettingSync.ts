/**
 * Keeps one of the settings that the Studio holds (`personSettings.held`) the
 * same in this window's own settings.
 *
 * The Studio's value counts, because the home machine may have changed it
 * while no window was open. So opening a window never sends what the window
 * had stored, with one exception: a Studio that was never given a value is
 * handed the window's, once. After that the window sends only what changes in
 * it, and takes every change that the Studio tells it of.
 */
import type { HeldPersonSettings } from '../../../../packages/studio-protocol/src/public'
import { useWorkspaceStore } from '../store/workspaceStore'
import { agentSettingsApi } from '../studio/agentSettings'

type AppSettings = ReturnType<typeof useWorkspaceStore.getState>['appSettings']

export function followHeldSetting<T>(options: {
  /** The value in what the Studio holds, or null when it was never given one. */
  held: (from: HeldPersonSettings) => T | null
  /** The value in this window's settings, normalized. */
  read: (settings: AppSettings) => T
  /** Put a value into this window's settings. */
  write: (settings: AppSettings, value: T) => void
  send: (value: T) => Promise<void>
}): () => void {
  let stopped = false
  // Until the Studio has said what it holds, a change in the window is the person's and is sent.
  let settledKey = JSON.stringify(options.read(useWorkspaceStore.getState().appSettings))
  let sending = 0
  /** What the Studio said while a change of this window's own was on its way there. */
  let heard: T | null = null

  const adopt = (value: T): void => {
    if (stopped) return
    if (sending > 0) {
      heard = value
      return
    }
    const key = JSON.stringify(value)
    if (key === JSON.stringify(options.read(useWorkspaceStore.getState().appSettings))) {
      settledKey = key
      return
    }
    settledKey = key
    useWorkspaceStore.setState((state) => options.write(state.appSettings, value))
  }

  const send = (value: T): void => {
    settledKey = JSON.stringify(value)
    sending += 1
    void options
      .send(value)
      // The next change in the window sends the whole value again.
      .catch(() => {
        settledKey = ''
      })
      .finally(() => {
        sending -= 1
        if (sending > 0 || heard === null) return
        const last = heard
        heard = null
        adopt(last)
      })
  }

  const stopStore = useWorkspaceStore.subscribe((state) => {
    const value = options.read(state.appSettings)
    if (JSON.stringify(value) !== settledKey) send(value)
  })
  const stopPush = agentSettingsApi.onHeldSettingsChanged((from) => {
    const value = options.held(from)
    if (value !== null) adopt(value)
  })
  void agentSettingsApi
    .heldSettings()
    .then((from) => {
      if (stopped) return
      const value = options.held(from)
      if (value !== null) adopt(value)
      else if (sending === 0) send(options.read(useWorkspaceStore.getState().appSettings))
    })
    // An older Studio does not say. The window then sends only what changes in it.
    .catch(() => undefined)

  return () => {
    stopped = true
    stopStore()
    stopPush()
  }
}

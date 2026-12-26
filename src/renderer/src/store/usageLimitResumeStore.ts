import { create } from 'zustand'

import { copy } from '../../../shared/copy'
import { reportFailure } from '../utils/reportFailure'
import { followPushedState, sharedFollow } from './pushedState'
import { windowChatStores, type ChatStoresApi } from '../studio/chatStores'

import type { UsageLimitResumeState, UsageLimitResumeUpdate } from '../../../shared/usage-limit-resume'

// The chats a usage limit stopped and the resume each has, as the window's
// Studio last told them (`usageLimitResumes.*`), with the setting that
// schedules one for every such chat. Held once per window so every chat's tray
// and Settings read one answer. Not persisted: the Studio keeps them, in a
// file of its own.
//
// Subscribed only while something draws it: every Claude or Codex chat
// retains it as it mounts, and Settings while its switch is on screen.

type UsageLimitResumeStore = {
  state: UsageLimitResumeState | null
  setState: (state: UsageLimitResumeState) => void
}

export const useUsageLimitResumeStore = create<UsageLimitResumeStore>()((set) => ({
  state: null,
  setState: (state) => set({ state }),
}))

type UsageLimitResumeApi = Partial<
  Pick<ChatStoresApi, 'usageLimitResumes' | 'updateUsageLimitResume' | 'onUsageLimitResumesChanged'>
>

const follow = sharedFollow((api: UsageLimitResumeApi) =>
  followPushedState({
    read: () => api.usageLimitResumes?.(),
    subscribe: (take) => api.onUsageLimitResumesChanged?.(take),
    take: useUsageLimitResumeStore.getState().setState,
  }),
)

/** Keep the store on main's answer while the caller draws it. Returns the release. */
export function retainUsageLimitResumes(api: UsageLimitResumeApi | null = windowChatStores()): () => void {
  return api ? follow(api) : () => {}
}

/** Ask main for a change; the store takes main's answer, which is the state after it. */
export async function updateUsageLimitResume(
  update: UsageLimitResumeUpdate,
  api: UsageLimitResumeApi | null = windowChatStores(),
): Promise<void> {
  if (typeof api?.updateUsageLimitResume !== 'function') return
  try {
    useUsageLimitResumeStore.getState().setState(await api.updateUsageLimitResume(update))
  } catch (error) {
    reportFailure(
      copy.store.usageLimitResumeStore.couldNotChange,
      error,
      () => void updateUsageLimitResume(update, api),
    )
  }
}

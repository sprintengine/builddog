import type { WorkingChat } from '../../../../../shared/background-mode'
import { shownResidentDesktops, type ResidentDesktop } from '../../../studio/residents'
import type { RemoteConversation } from './remoteSessionsModel'

// Tells main what is working on the other machines, for the count in the menu
// bar (`src/main/working-chats.ts`). Only a window follows a paired desktop, so
// main cannot know this by itself. This computer's own chats and agents are
// not told, because main hears of them with or without a window.

type Row = Pick<RemoteConversation, 'environmentId' | 'workspaceId' | 'title' | 'activity' | 'lastKnown'>

/** The other machines' chats and long-lived agents that are working, as their machines say it now. */
export function workingElsewhere(rows: readonly Row[], desktops: readonly ResidentDesktop[]): WorkingChat[] {
  const chats = rows.flatMap(({ environmentId, workspaceId, title, activity, lastKnown }) =>
    // A machine that is not answering says nothing about now.
    environmentId && activity === 'working' && !lastKnown ? [{ name: title, environmentId, chatId: workspaceId }] : [],
  )
  const residents = shownResidentDesktops(desktops)
    .filter((desktop) => desktop.name !== null)
    .flatMap(({ snapshot }) => snapshot.residents)
    .flatMap(({ name, state, chat }) =>
      state === 'working' && chat ? [{ name, environmentId: chat.environmentId, chatId: chat.workspaceId }] : [],
    )
  return [...chats, ...residents]
}

export function createWorkingChatsReport(send: (chats: WorkingChat[]) => Promise<void> | undefined) {
  let rows: readonly Row[] = []
  let desktops: readonly ResidentDesktop[] = []
  // Null until something is told: the first is told even when it is nothing,
  // because the page before a reload may have told main of some.
  let told: string | null = null
  const tell = (): void => {
    const working = workingElsewhere(rows, desktops)
    const text = JSON.stringify(working)
    if (text === told) return
    told = text
    void send(working)?.catch(() => {
      // Told again with the next change.
      told = null
    })
  }
  return {
    chats(next: readonly Row[]): void {
      rows = next
      tell()
    },
    residents(next: readonly ResidentDesktop[]): void {
      desktops = next
      tell()
    },
  }
}

export const workingChatsReport = createWorkingChatsReport((chats) => window.api?.setWorkingChats?.(chats))

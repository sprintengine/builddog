import { parseEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import type { WorkingChat } from '../../../../../shared/background-mode'
import { environmentOfRoute, type EnvironmentEntry } from '../../../../../shared/environments'
import { shownResidentDesktops, type ResidentDesktop } from '../../../studio/residents'
import type { RemoteConversation } from './remoteSessionsModel'

// Tells main what is working on the other machines, for the count in the menu
// bar (`src/main/working-chats.ts`). Only a window follows a paired desktop, so
// main cannot know this by itself. This computer's own chats and agents are
// not told, because main hears of them with or without a window.

type Row = Pick<RemoteConversation, 'environmentId' | 'workspaceId' | 'title' | 'activity' | 'lastKnown'>

/** The other machines' chats and long-lived agents that are working, as their machines say it now. */
export function workingElsewhere(
  rows: readonly Row[],
  desktops: readonly ResidentDesktop[],
  environments: readonly EnvironmentEntry[],
): WorkingChat[] {
  const chats = rows.flatMap(({ environmentId, workspaceId, title, activity, lastKnown }) =>
    // A machine that is not answering says nothing about now.
    environmentId && activity === 'working' && !lastKnown ? [{ name: title, environmentId, chatId: workspaceId }] : [],
  )
  // What a desktop last said of its agents is kept while it is away, so its connection says whether that is now.
  const answers = ({ target }: ResidentDesktop): boolean => {
    const route = parseEnvironmentRoute(target.route)
    return route !== null && environmentOfRoute(environments, route)?.connection.state === 'up'
  }
  const residents = shownResidentDesktops(desktops)
    .filter((desktop) => desktop.name !== null && answers(desktop))
    .flatMap(({ snapshot }) => snapshot.residents)
    .flatMap(({ name, state, chat }) =>
      state === 'working' && chat ? [{ name, environmentId: chat.environmentId, chatId: chat.workspaceId }] : [],
    )
  return [...chats, ...residents]
}

export function createWorkingChatsReport(send: (chats: WorkingChat[]) => Promise<void> | undefined) {
  let rows: readonly Row[] = []
  let desktops: readonly ResidentDesktop[] = []
  let environments: readonly EnvironmentEntry[] = []
  // Null until something is told: the first is told even when it is nothing,
  // because the page before a reload may have told main of some.
  let told: string | null = null
  const tell = (): void => {
    const working = workingElsewhere(rows, desktops, environments)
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
    environments(next: readonly EnvironmentEntry[]): void {
      environments = next
      tell()
    },
  }
}

export const workingChatsReport = createWorkingChatsReport((chats) => window.api?.setWorkingChats?.(chats))

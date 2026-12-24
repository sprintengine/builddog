import type { WorkingChat } from '../shared/background-mode'
import { copy } from '../shared/copy'
import type { WorkingAgent } from './agent-keep-awake'

// What is working now, for the count beside the icon in the macOS menu bar and
// the list in the tray's menu: the chats with a turn running and the
// long-lived agents at work, each once, by the address that opens it.
//
// Two sources, because no one place follows every machine:
// - The agents that keep-awake counts, from the phases that the server sends
//   the shell: this desktop's own chats and terminals, its long-lived agents,
//   and the chats on its WSL distributions, SSH machines and containers. These
//   are known with or without a window.
// - What each open window says is working on the other machines that it follows.
//   Only a window follows a paired desktop's chats, so with no window open
//   those are not counted.
// A chat on an SSH machine is in both, and its address makes it one.

export type WorkingChatsDeps = {
  /** This desktop's environment, whose own chats the unmarked agents are in. */
  environmentId: string
  agents(): readonly WorkingAgent[]
  /** The sidebar's title for a chat of this desktop's; null for one that it does not list. */
  chatTitle(workspaceId: string): string | null
}

export type WorkingChats = ReturnType<typeof createWorkingChats>

export function createWorkingChats(deps: WorkingChatsDeps) {
  const byWindow = new Map<number, readonly WorkingChat[]>()
  const listeners = new Set<() => void>()
  const changed = (): void => {
    for (const listener of listeners) listener()
  }

  function ownChat({ workspaceId, machineChat }: WorkingAgent): WorkingChat | null {
    if (!workspaceId) return null
    const title = machineChat ? machineChat.title : deps.chatTitle(workspaceId)
    if (title === null) return null
    return {
      name: title || copy.main.appServices.chat,
      environmentId: machineChat?.environmentId ?? deps.environmentId,
      chatId: workspaceId,
    }
  }

  return {
    list(): WorkingChat[] {
      const chats = new Map<string, WorkingChat>()
      for (const chat of [...deps.agents().map(ownChat), ...[...byWindow.values()].flat()]) {
        if (!chat) continue
        const address = `${chat.environmentId}\0${chat.chatId}`
        if (!chats.has(address)) chats.set(address, chat)
      }
      return [...chats.values()]
    },
    /** What a window says is working on the machines that it follows, in place of what it said before. */
    setFromWindow(windowId: number, chats: readonly WorkingChat[]): void {
      byWindow.set(windowId, chats)
      changed()
    },
    /** A window has gone, and what it said with it. */
    dropWindow(windowId: number): void {
      if (byWindow.delete(windowId)) changed()
    },
    /** The agents that keep-awake counts changed. */
    changed,
    onChanged(listener: () => void): void {
      listeners.add(listener)
    },
  }
}

import type { IpcMain, WebContents } from 'electron'

import type { WorkingChat } from '../../shared/background-mode'
import type { WorkingChats } from '../working-chats'

function workingChatOf(value: unknown): WorkingChat[] {
  if (!value || typeof value !== 'object') return []
  const { name, environmentId, chatId } = value as Partial<Record<keyof WorkingChat, unknown>>
  if (typeof name !== 'string' || typeof environmentId !== 'string' || typeof chatId !== 'string') return []
  return [{ name, environmentId, chatId }]
}

/**
 * A window says what is working on the other machines that it follows
 * (working-chats.ts). It counts until the window says otherwise, closes or
 * crashes.
 */
export function registerWorkingChatsIpc(
  ipcMain: IpcMain,
  workingChats: Pick<WorkingChats, 'setFromWindow' | 'dropWindow'>,
): void {
  const heard = new WeakSet<WebContents>()
  ipcMain.handle('app:set-working-chats', ({ sender }, chats: unknown): void => {
    const { id } = sender
    if (!heard.has(sender)) {
      heard.add(sender)
      sender.once('destroyed', () => workingChats.dropWindow(id))
      sender.on('render-process-gone', () => workingChats.dropWindow(id))
    }
    workingChats.setFromWindow(id, Array.isArray(chats) ? chats.flatMap(workingChatOf) : [])
  })
}

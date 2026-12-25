import type { WindowAtPoint } from '../../../../shared/ipc/window'

// What a tab that was dragged out of its window does when it is let go, by
// the kind of tab and the window of the app that is under the pointer. A drop
// inside the tab's own window never reaches this: the layout handles it.
//
// - An open file opens in the editor window, wherever it is let go. Over the
//   editor window, it joins that window's tabs. One that is read from its
//   chat's server stays, because the editor window reads only by path.
// - A tool joins a pop-out window of its own chat. Over the desktop it pops
//   out into a new window. Over any other window it stays, because a tool
//   belongs to its chat.
// - A chat moves into the workspace window that it is let go over, or into a
//   new window over the desktop. Over any other window it stays.

export type DraggedTab =
  /** `onServer`: read from its chat's server, not by its path (`serverDocuments.ts`). */
  { kind: 'file'; onServer?: true } | { kind: 'tool'; paneTabId: string; poppedOut: boolean } | { kind: 'chat' }

export type TabDropAction =
  | { type: 'none' }
  | { type: 'pop-out-file' }
  | { type: 'pop-out-tool'; paneTabId: string }
  | { type: 'join-pop-out'; paneTabId: string; popOutId: string }
  /** `windowId` null is a new window. */
  | { type: 'move-chat'; windowId: string | null }

export type TabDropContext = {
  /** The id of the workspace window that the tab came from. */
  ownWindowId: string
  /** Whether a pop-out window holds tabs of the dragged tab's chat. */
  isPopOutOfChat: (popOutId: string) => boolean
}

const NONE: TabDropAction = { type: 'none' }

export function tabDropAction(tab: DraggedTab, target: WindowAtPoint | null, context: TabDropContext): TabDropAction {
  switch (tab.kind) {
    case 'file':
      return tab.onServer ? NONE : { type: 'pop-out-file' }
    case 'tool':
      // A tool that is out in a window already is only its placeholder here.
      if (tab.poppedOut) return NONE
      if (target === null) return { type: 'pop-out-tool', paneTabId: tab.paneTabId }
      if (target.kind === 'pane' && context.isPopOutOfChat(target.popOutId))
        return { type: 'join-pop-out', paneTabId: tab.paneTabId, popOutId: target.popOutId }
      return NONE
    case 'chat':
      if (target === null) return { type: 'move-chat', windowId: null }
      if (target.kind === 'workspace' && target.windowId !== context.ownWindowId)
        return { type: 'move-chat', windowId: target.windowId }
      return NONE
  }
}

/**
 * Whether letting the tab go over this window puts it in this window. It is
 * read from `tabDropAction`, so that a window lights up for a drop exactly
 * when the drop would land in it. An open file opens in the editor window
 * wherever it is let go, so only the editor window takes it. The tab's own
 * window never takes it: a file or a tool never goes into a workspace window,
 * and a chat does not move into the window that it is in.
 */
export function windowTakesTab(tab: DraggedTab, target: WindowAtPoint, context: TabDropContext): boolean {
  const action = tabDropAction(tab, target, context)
  switch (action.type) {
    case 'pop-out-file':
      return target.kind === 'file'
    case 'join-pop-out':
      return true
    case 'move-chat':
      return action.windowId !== null
    case 'pop-out-tool':
    case 'none':
      return false
  }
}

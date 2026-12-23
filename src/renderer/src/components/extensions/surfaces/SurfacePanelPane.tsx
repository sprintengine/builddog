import { useEffect, useRef, useState, type ReactElement } from 'react'

import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { STUDIO_SURFACE_PANELS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../shared/copy'
import { onPanelOpenArgs, takePanelOpenArgs } from '../../../modules/extension-panel-args'
import { focusWindowChat, openWindowChat, openWindowChatOn, openWindowFile } from '../../../modules/window-tab-focus'
import type { InternalRendererHost } from '../../../modules/renderer-host'
import { holdEnvironmentStudio } from '../../../studio/environmentStudio'
import { windowStudioClient } from '../../../studio/windowStudioClient'
import { quoteInChat, showInChat } from '../../panels/agentChat/chatDelivery'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { useOptionalConfirmDialog } from '../../ui/ConfirmDialog'
import { createExtensionOpener, type ExtensionOpener } from '../extensionOpener'
import { createSurfacePanelSession, type SurfacePanelSession } from './surfacePanelSession'
import { SurfacePanelView } from './SurfacePanelView'

// A pane tab that shows a surface panel. The panel belongs to the machine
// that the pane's chat belongs to, as everything beside the chat does: this
// window's own Studio for its own chats, and the chat's machine for a chat on
// another machine, reached through the client that the window holds to it.
// A browser tab's chats are its server's, so it draws that server's panels.
// A web address that the panel opens is asked of the person first
// (extensionOpener.ts).

export function SurfacePanelPane({
  extensionKey,
  panelId,
  workspaceId,
  paneTabId,
  host,
  extensionName,
}: {
  extensionKey: string
  panelId: string
  /** The window's layer that the pane belongs to. */
  workspaceId: string
  paneTabId?: string
  /** The extension's host in this window, when this window's Studio runs it: where a press opens a link or a file. */
  host?: InternalRendererHost
  /** The extension's name, as the question before opening a link gives it; absent, its key. */
  extensionName?: string
}): ReactElement {
  const chat = usePaneChat(workspaceId)
  const route = chat.environment?.route ?? null
  const machineName = chat.environment?.name ?? null
  const [session, setSession] = useState<SurfacePanelSession | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // What the tab was last opened with. Taking it hands it over once, so it is kept here for a session that the
  // effect makes again while the tab shows (the chat's machine or the window's host changed).
  const openArgs = useRef<{ tab: string; args: unknown } | null>(null)
  const dialogs = useOptionalConfirmDialog()
  const dialogsRef = useRef(dialogs)
  dialogsRef.current = dialogs
  const opener = useRef<ExtensionOpener>(async () => false)

  useEffect(() => {
    let ended = false
    let made: SurfacePanelSession | null = null
    let release = (): void => undefined
    setSession(null)
    setFailure(null)
    let client: Promise<StudioClient>
    if (route !== null && machineName !== null) {
      const hold = holdEnvironmentStudio({ route, name: machineName })
      release = () => hold.release()
      client = hold.client
    } else client = windowStudioClient()
    // Closing the panel withdraws a question about a link that is still open.
    const closing = new AbortController()
    opener.current = createExtensionOpener({
      extensionKey,
      extensionName: extensionName ?? extensionKey,
      dialog: () => dialogsRef.current,
      // A pane whose extension runs on another machine has no host here: the window's own link path opens it.
      openWeb: async (url) =>
        host ? (await host.openExternal(url)).ok : ((await window.api?.openExternal?.(url))?.ok ?? false),
      openMail: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
      signal: closing.signal,
    })
    const openUrl = (url: string): void => void opener.current(url)
    /**
     * Where a press that names a workspace opens: null for the panel's own,
     * `here` for another workspace of this machine, and `there` for another
     * workspace of the machine that a pane's chat is on.
     */
    const elsewhere = (named: string | undefined): 'here' | 'there' | null =>
      named === undefined || named === (route === null ? workspaceId : chat.chatId)
        ? null
        : route === null
          ? 'here'
          : 'there'
    /** Brings the chat that a press names to the front of this window, whichever machine it is on. */
    const reach = ({ id, workspaceId: named }: { id: string; workspaceId?: string }) => {
      if (named === undefined || elsewhere(named) === null) return focusWindowChat({ workspaceId, agentId: id })
      const target = { workspaceId: named, agentId: id }
      return route === null ? openWindowChat(target) : openWindowChatOn({ ...target, route })
    }
    void client.then(
      (studio) => {
        if (ended) return
        if (!studio.supports(STUDIO_SURFACE_PANELS_CAPABILITY)) {
          setFailure(copy.extensions.surfacePanel.noStudio)
          return
        }
        const taken = paneTabId ? takePanelOpenArgs(paneTabId) : undefined
        if (paneTabId && taken !== undefined) openArgs.current = { tab: paneTabId, args: taken }
        const args = paneTabId && openArgs.current?.tab === paneTabId ? openArgs.current.args : undefined
        // The chat in front now, on whichever machine it runs. It is read once, so that going to another chat of
        // the workspace does not open the panel afresh.
        const agentId = useWorkspaceStore.getState().focusedAgentByWorkspaceId[workspaceId]
        made = createSurfacePanelSession({
          client: studio,
          panel: {
            extensionId: extensionKey,
            panelId,
            // The chat's own id on its machine, which is the workspace that its panels are kept for.
            workspaceId: route === null ? workspaceId : chat.chatId,
            ...(agentId ? { agentId } : {}),
            ...(args === undefined ? {} : { args }),
          },
          openUrl,
          // The chat comes to the front in this window, whichever machine runs the extension. A press that names
          // another chat of the panel's machine opens that chat here, as a door's press does.
          openChat: (target) => showInChat(() => reach(target), target.id, target.item),
          quoteInChat: (quote) => quoteInChat(() => reach(quote), quote.id, quote.text),
          openFile: (file) => {
            const at = {
              ...(file.line === undefined ? {} : { line: file.line }),
              ...(file.column === undefined ? {} : { column: file.column }),
            }
            const where = elsewhere(file.workspaceId)
            // Files of another workspace over there have no way into this window.
            if (where === 'there') return false
            if (where === 'here') return openWindowFile({ workspaceId: file.workspaceId!, path: file.path, ...at })
            void host?.focusTab({ workspaceId, kind: 'file', id: file.path, ...at })
            return true
          },
          locale: navigator.language,
          warn: (message) => console.warn(`[extensions] ${extensionKey} panel ${panelId}: ${message}`),
        })
        setSession(made)
      },
      () => {
        if (!ended) setFailure(copy.extensions.surfacePanel.noStudio)
      },
    )
    // Opened again while it shows, by the worker or an agent: its view starts again from the new args.
    const stopOpens = paneTabId
      ? onPanelOpenArgs(paneTabId, (args) => {
          if (!made) return false
          openArgs.current = { tab: paneTabId, args }
          made.reopen(args)
          return true
        })
      : null
    return () => {
      ended = true
      closing.abort()
      stopOpens?.()
      made?.close()
      release()
    }
  }, [extensionKey, extensionName, panelId, workspaceId, paneTabId, route, machineName, chat.chatId, host])

  if (failure) {
    return (
      <div className="flex h-full items-center justify-center p-[var(--sem-space-lg)]">
        <p className="max-w-[40ch] text-center text-muted">{failure}</p>
      </div>
    )
  }
  if (!session) return <div className="h-full" aria-busy="true" />
  return (
    <SurfacePanelView session={session} openLink={(href) => void opener.current(href)} locale={navigator.language} />
  )
}

import { useEffect, useRef, useState, type ReactElement } from 'react'

import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { STUDIO_SURFACE_PANELS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../shared/copy'
import { onPanelOpenArgs, takePanelOpenArgs } from '../../../modules/extension-panel-args'
import type { InternalRendererHost } from '../../../modules/renderer-host'
import { holdEnvironmentStudio } from '../../../studio/environmentStudio'
import { windowStudioClient } from '../../../studio/windowStudioClient'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { createSurfacePanelSession, type SurfacePanelSession } from './surfacePanelSession'
import { SurfacePanelView } from './SurfacePanelView'

// A pane tab that shows a surface panel. The panel belongs to the machine
// that the pane's chat belongs to, as everything beside the chat does: this
// window's own Studio for its own chats, and the chat's machine for a chat on
// another machine, reached through the client that the window holds to it.
// A browser tab's chats are its server's, so it draws that server's panels.

const MAILTO = /^mailto:/iu

export function SurfacePanelPane({
  extensionKey,
  panelId,
  workspaceId,
  paneTabId,
  host,
}: {
  extensionKey: string
  panelId: string
  /** The window's layer that the pane belongs to. */
  workspaceId: string
  paneTabId?: string
  /** The extension's host in this window, when this window's Studio runs it: where a press opens a link, a chat or a file. */
  host?: InternalRendererHost
}): ReactElement {
  const chat = usePaneChat(workspaceId)
  const route = chat.environment?.route ?? null
  const machineName = chat.environment?.name ?? null
  const [session, setSession] = useState<SurfacePanelSession | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // What the tab was last opened with. Taking it hands it over once, so it is kept here for a session that the
  // effect makes again while the tab shows (the chat's machine or the window's host changed).
  const openArgs = useRef<{ tab: string; args: unknown } | null>(null)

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
    const openUrl = (url: string): void => {
      if (MAILTO.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
      else void host?.openExternal(url)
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
        made = createSurfacePanelSession({
          client: studio,
          panel: {
            extensionId: extensionKey,
            panelId,
            // The chat's own id on its machine, which is the workspace that its panels are kept for.
            workspaceId: route === null ? workspaceId : chat.chatId,
            ...(args === undefined ? {} : { args }),
          },
          openUrl,
          openChat: (id) => void host?.focusTab({ workspaceId, kind: 'chat', id }),
          openFile: (file) =>
            void host?.focusTab({
              workspaceId,
              kind: 'file',
              id: file.path,
              ...(file.line === undefined ? {} : { line: file.line }),
              ...(file.column === undefined ? {} : { column: file.column }),
            }),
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
      stopOpens?.()
      made?.close()
      release()
    }
  }, [extensionKey, panelId, workspaceId, paneTabId, route, machineName, chat.chatId, host])

  if (failure) {
    return (
      <div className="flex h-full items-center justify-center p-[var(--sem-space-lg)]">
        <p className="max-w-[40ch] text-center text-muted">{failure}</p>
      </div>
    )
  }
  if (!session) return <div className="h-full" aria-busy="true" />
  return (
    <SurfacePanelView
      session={session}
      openLink={(href) =>
        MAILTO.test(href) ? window.open(href, '_blank', 'noopener,noreferrer') : void host?.openExternal(href)
      }
      locale={navigator.language}
    />
  )
}

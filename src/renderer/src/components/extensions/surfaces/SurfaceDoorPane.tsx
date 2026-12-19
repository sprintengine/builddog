import { useEffect, useRef, useState, type ReactElement } from 'react'

import { STUDIO_SURFACE_PANELS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { copy } from '../../../../../shared/copy'
import { extensionSurfaceId } from '../../../../../shared/modules/extension-ids'
import { attachDoorNavFrame, getDoorNav, setDoorNav } from '../../../modules/door-nav'
import { openWindowChat, openWindowChatOn, openWindowFile } from '../../../modules/window-tab-focus'
import type { InternalRendererHost } from '../../../modules/renderer-host'
import { windowStudioClient } from '../../../studio/windowStudioClient'
import { useOptionalConfirmDialog } from '../../ui/ConfirmDialog'
import { createExtensionOpener, type ExtensionOpener } from '../extensionOpener'
import { doorRowToRestore } from '../../../../../../packages/surface-reader/src/session'
import { createSurfacePanelSession, type SurfacePanelSession } from './surfacePanelSession'
import { SurfacePanelView } from './SurfacePanelView'

// A door with `"ui": "surface"`: BuildDog draws it full window from the layout
// and data that the extension's worker sends, with the renderer that draws a
// surface panel. A door belongs to the window's own machine, as a frame door
// does, and to no workspace, so its worker keeps one model for it.
//
// A door with a sidebar keeps its list in its model at `/nav`. The session
// reads it, and this pane hands it to the window's store of door lists
// (door-nav.ts), which the sidebar draws as it draws a frame door's list. The
// pane takes the frame's place there too: what the person does with the list
// comes here, and goes to the worker as the actions `nav.select`, `nav.create`
// and `nav.menu`. A web address that the door opens is asked of the person
// first (extensionOpener.ts). A chat or a file that the door opens names its
// workspace: the window leaves the door and opens it there.
//
// A door of a WSL distribution's or an SSH machine's server stands on this
// window's rail too (machine-doors.tsx), and is drawn from that server, over
// the client that the window holds to it. Its worker names workspaces of that
// server, which are not this window's, so a chat or a file that it opens is
// left where it is and the log says why.

export function SurfaceDoorPane({
  extensionKey,
  doorId,
  host,
  extensionName,
  client,
  route,
  surfaceId = extensionSurfaceId(extensionKey, doorId),
}: {
  extensionKey: string
  doorId: string
  /** The extension's host in this window: where a press opens a link. */
  host?: InternalRendererHost
  /** The extension's name, as the question before opening a link gives it; absent, its key. */
  extensionName?: string
  /** Another server's door: the client that the window holds to that server. Absent, the window's own Studio. */
  client?: Promise<StudioClient>
  /** Another server's door: the route that the window reaches that server by, where its chats are opened. */
  route?: string
  /** The id that this window keeps the door's list by; absent, the one that it gives its own doors. */
  surfaceId?: string
}): ReactElement {
  const [session, setSession] = useState<SurfacePanelSession | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const dialogs = useOptionalConfirmDialog()
  const dialogsRef = useRef(dialogs)
  dialogsRef.current = dialogs
  const opener = useRef<ExtensionOpener>(async () => false)

  useEffect(() => {
    let ended = false
    let made: SurfacePanelSession | null = null
    setSession(null)
    setFailure(null)
    // Closing the door withdraws a question about a link that is still open.
    const closing = new AbortController()
    opener.current = createExtensionOpener({
      extensionKey,
      extensionName: extensionName ?? extensionKey,
      dialog: () => dialogsRef.current,
      openWeb: async (url) =>
        host ? (await host.openExternal(url)).ok : ((await window.api?.openExternal?.(url))?.ok ?? false),
      openMail: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
      signal: closing.signal,
    })
    // A warning for the window's diagnostics log, for the extension's author.
    const warnUnnamed = (call: string): void =>
      console.warn(
        // not-copy: Read by the extension's author in the diagnostics log, not by a person in the door.
        `[extensions] ${extensionKey} door ${doorId}: ${call} in a door names the workspace (workspaceId).`,
      )
    // Another server's worker names workspaces of that server, which this window does not hold.
    const elsewhere = client !== undefined
    const warnElsewhere = (call: string): void =>
      console.warn(
        // not-copy: Read by the extension's author in the diagnostics log, not by a person in the door.
        `[extensions] ${extensionKey} door ${doorId}: ${call} names a workspace on the server that runs the door, which this window does not open.`,
      )
    void (client ?? windowStudioClient()).then(
      (studio) => {
        if (ended) return
        if (!studio.supports(STUDIO_SURFACE_PANELS_CAPABILITY)) {
          setFailure(copy.extensions.surfaceDoor.noStudio)
          return
        }
        made = createSurfacePanelSession({
          client: studio,
          // A door is in no workspace: every window that shows it shares one model.
          panel: { extensionId: extensionKey, panelId: doorId, workspaceId: null },
          words: copy.extensions.surfaceDoor,
          openUrl: (url) => void opener.current(url),
          // A door is in no workspace, so its press names the chat or the file's workspace. The door is left, and
          // the chat comes into this window as a chat opened from the sidebar does.
          openChat: (target) => {
            // A chat of the server that runs the door opens as that machine's sidebar row opens it.
            if (elsewhere && route !== undefined && target.workspaceId !== undefined)
              return openWindowChatOn({ route, workspaceId: target.workspaceId, agentId: target.id })
            if (elsewhere) {
              warnElsewhere('openChat')
              return false
            }
            if (target.workspaceId !== undefined)
              return openWindowChat({ workspaceId: target.workspaceId, agentId: target.id })
            warnUnnamed('openChat')
            return false
          },
          openFile: (file) => {
            if (elsewhere) {
              warnElsewhere('openFile')
              return false
            }
            if (file.workspaceId === undefined) {
              warnUnnamed('openFile')
              return false
            }
            return openWindowFile({
              workspaceId: file.workspaceId,
              path: file.path,
              ...(file.line === undefined ? {} : { line: file.line }),
              ...(file.column === undefined ? {} : { column: file.column }),
            })
          },
          locale: navigator.language,
          warn: (message) => console.warn(`[extensions] ${extensionKey} door ${doorId}: ${message}`),
        })
        setSession(made)
      },
      () => {
        if (!ended) setFailure(copy.extensions.surfaceDoor.noStudio)
      },
    )
    return () => {
      ended = true
      closing.abort()
      made?.close()
    }
  }, [extensionKey, extensionName, doorId, host, client, route])

  useSurfaceDoorNav(surfaceId, session)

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

/**
 * The door's list, from its session to the window's store of door lists, and
 * the person's use of the list, from the store to the session. The pane
 * attaches once the door is drawn, so that a row pressed while it loads waits
 * in the store, as it does for a frame that has not loaded yet.
 */
export function useSurfaceDoorNav(surfaceId: string, session: SurfacePanelSession | null): void {
  useEffect(() => {
    if (!session) return
    let shown = ''
    let detach: (() => void) | null = null
    // Set before attaching: attaching replays a press that waited, which redraws the door and runs this
    // again before attachDoorNavFrame has returned, and a second attachment would outlive the session.
    let attached = false
    // The row that the person chose when the door was open before. The window keeps the list while it lives, and
    // the door is told the row again once it is drawn, since a viewer starts with fresh data each time.
    const remembered = getDoorNav(surfaceId).nav?.selected
    const follow = () => {
      if (!attached && session.state().view?.ok) {
        attached = true
        const restore = doorRowToRestore(session.state().nav, remembered)
        if (restore !== null) session.navigate('nav.select', { id: restore })
        detach = attachDoorNavFrame(surfaceId, (event, payload) => session.navigate(event, payload))
      }
      // Read after attaching: what attaching sent has changed the list's selection.
      const state = session.state()
      if (state.nav) {
        const text = JSON.stringify(state.nav)
        if (text !== shown) {
          shown = text
          setDoorNav(surfaceId, state.nav)
        }
      }
    }
    follow()
    const stop = session.subscribe(follow)
    return () => {
      stop()
      detach?.()
    }
  }, [surfaceId, session])
}

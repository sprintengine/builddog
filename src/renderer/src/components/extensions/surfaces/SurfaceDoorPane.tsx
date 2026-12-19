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
import {
  createMergedDoorSession,
  type MergedDoorServer,
  type MergedDoorSession,
} from '../../../../../../packages/surface-reader/src/merge'
import { readDoorMerge, type ExtensionDoorMerge } from '../../../../../../packages/extension-sdk/src/door-merge'
import { useDoorServers, type DoorServer } from '../../../modules/door-servers'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { holdEnvironmentStudio, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { createSurfacePanelSession, type SurfacePanelSession } from './surfacePanelSession'
import { SurfacePanelView } from './SurfacePanelView'

// A door with `"ui": "surface"`: BuildDog draws it full window from the layout
// and data that the extension's worker sends, with the renderer that draws a
// surface panel. A door belongs to no workspace, so its worker keeps one model
// for it.
//
// The window shows one door for each extension, merged from every server that
// it reaches and that has it (docs/decisions/0002-one-door-for-each-extension.md):
// its own server, and the paired desktops, WSL distributions and SSH machines
// that machine-doors.tsx follows (door-servers.ts). The pane holds one session
// for each of those servers and draws them through the merge layer
// (packages/surface-reader/src/merge.ts), which the phone and a browser tab
// draw through too. With one server, the door is that server's surface as it
// drew it.
//
// A door with a sidebar keeps its list in its model at `/nav`. The merged
// session joins every server's list, and this pane hands it to the window's
// store of door lists (door-nav.ts), which the sidebar draws as it draws a
// frame door's list. What the person does with the list comes here, and goes
// to the servers as the actions `nav.select`, `nav.create` and `nav.menu`. A
// web address that the door opens is asked of the person first
// (extensionOpener.ts). A chat or a file that the window's own server's door
// opens names its workspace: the window leaves the door and opens it there.
// Another server's worker names workspaces of that server, which are not this
// window's, so a chat or a file that it opens is left where it is and the log
// says why.

/** What the window's own server is called in a merged door's sidebar. */
function ownMachineName(): string {
  const own = currentEnvironments().find((entry) => entry.routes[0]?.kind === 'local')
  return own?.displayName ?? copy.extensions.surfaceDoor.thisComputer
}

export function SurfaceDoorPane({
  extensionKey,
  doorId,
  host,
  extensionName,
  own = true,
  merge,
  surfaceId = extensionSurfaceId(extensionKey, doorId),
}: {
  extensionKey: string
  doorId: string
  /** The extension's host in this window: where a press opens a link. */
  host?: InternalRendererHost
  /** The extension's name, as the question before opening a link gives it; absent, its key. */
  extensionName?: string
  /** Whether the window's own server has the door. False for a door that only other servers have. */
  own?: boolean
  /** What the door declares about merging, as the window's own server has it; absent, the first other server's. */
  merge?: ExtensionDoorMerge | null
  /** The id that this window keeps the door's list by; absent, the one that it gives its own doors. */
  surfaceId?: string
}): ReactElement {
  const [session, setSession] = useState<MergedDoorSession | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const dialogs = useOptionalConfirmDialog()
  const dialogsRef = useRef(dialogs)
  dialogsRef.current = dialogs
  const opener = useRef<ExtensionOpener>(async () => false)
  const others = useDoorServers(extensionKey, doorId)
  // The lead's declaration: the window's own server's, or else the first other server's.
  const declared = readDoorMerge(own ? merge : others[0]?.door.merge) ?? null
  const mergeKey = JSON.stringify(declared)
  // The other servers that have the door now, which the session below follows while it lives.
  const followed = useRef<readonly DoorServer[]>(others)
  followed.current = others
  const followers = useRef<((list: readonly DoorServer[]) => void) | null>(null)
  useEffect(() => {
    followers.current?.(others)
  }, [others])

  useEffect(() => {
    let ended = false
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
    const warn = (message: string): void => console.warn(`[extensions] ${extensionKey} door ${doorId}: ${message}`)
    const merged = createMergedDoorSession({
      merge: JSON.parse(mergeKey) as ExtensionDoorMerge | null,
      words: { onMachine: (label, machine) => copy.modules.machineDoors.onMachine(label, machine) },
      warn,
    })
    setSession(merged)
    // The other servers come and go while the door is open (below).
    const servers = new Map<string, { server: MergedDoorServer | null; release: () => void }>()
    const place = (): void => {
      if (ended) return
      const order = [WINDOW_STUDIO_ROUTE, ...followed.current.map((each) => each.route)]
      merged.setServers(
        order.flatMap((route) => {
          const held = servers.get(route)?.server
          return held ? [held] : []
        }),
      )
    }
    const follow = (list: readonly DoorServer[]): void => {
      for (const [route, held] of [...servers]) {
        if (route === WINDOW_STUDIO_ROUTE || list.some((each) => each.route === route)) continue
        servers.delete(route)
        held.release()
      }
      for (const target of list) {
        if (servers.has(target.route)) continue
        const hold = holdEnvironmentStudio({ route: target.route, name: target.name })
        const entry: { server: MergedDoorServer | null; release: () => void } = {
          server: null,
          release: () => hold.release(),
        }
        servers.set(target.route, entry)
        void hold.client.then(
          (studio) => {
            if (ended || servers.get(target.route) !== entry) return
            if (!studio.supports(STUDIO_SURFACE_PANELS_CAPABILITY)) return
            entry.server = {
              key: target.route,
              name: target.name,
              session: doorSession(studio, extensionKey, doorId, opener, target, warn),
            }
            place()
          },
          (error: unknown) =>
            // not-copy: A line for the diagnostics log, which no person reads in the door.
            warn(`${target.name} could not be reached: ${String(error)}`),
        )
      }
      place()
    }
    if (own)
      void windowStudioClient().then(
        (studio) => {
          if (ended) return
          if (!studio.supports(STUDIO_SURFACE_PANELS_CAPABILITY)) {
            setFailure(copy.extensions.surfaceDoor.noStudio)
            return
          }
          servers.set(WINDOW_STUDIO_ROUTE, {
            server: {
              key: WINDOW_STUDIO_ROUTE,
              name: ownMachineName(),
              own: true,
              session: doorSession(studio, extensionKey, doorId, opener, null, warn),
            },
            release: () => undefined,
          })
          place()
        },
        () => {
          if (!ended) setFailure(copy.extensions.surfaceDoor.noStudio)
        },
      )
    followers.current = follow
    follow(followed.current)
    return () => {
      ended = true
      followers.current = null
      closing.abort()
      merged.close()
      for (const held of servers.values()) held.release()
      servers.clear()
    }
  }, [extensionKey, extensionName, doorId, host, own, mergeKey])

  useSurfaceDoorNav(surfaceId, session)

  if (failure && !others.length) {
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
 * One server's session of a door. The window's own server's door opens a chat
 * or a file in this window. Another server's (`elsewhere` names it) names
 * workspaces of that server, which this window does not hold, so the press
 * opens nothing and the log says why.
 */
function doorSession(
  studio: StudioClient,
  extensionKey: string,
  doorId: string,
  opener: { current: ExtensionOpener },
  /** The other server that runs this part of the door: its route and its name. Null for the window's own. */
  elsewhere: { route: string; name: string } | null,
  warn: (message: string) => void,
): SurfacePanelSession {
  const unnamed = (call: string) =>
    // not-copy: Read by the extension's author in the diagnostics log, not by a person in the door.
    warn(`${call} in a door names the workspace (workspaceId).`)
  const away = (call: string) =>
    // not-copy: Read by the extension's author in the diagnostics log, not by a person in the door.
    warn(
      `${call} names a workspace on ${elsewhere?.name ?? ''}, the server that runs the door, which this window does not open.`,
    )
  return createSurfacePanelSession({
    client: studio,
    // A door is in no workspace: every window that shows it shares one model.
    panel: { extensionId: extensionKey, panelId: doorId, workspaceId: null },
    words: copy.extensions.surfaceDoor,
    openUrl: (url) => void opener.current(url),
    // A door is in no workspace, so its press names the chat or the file's workspace. The door is left, and
    // the chat comes into this window as a chat opened from the sidebar does.
    openChat: (target) => {
      // A chat of the server that runs this part of the door opens as that machine's sidebar row opens it.
      if (elsewhere !== null && target.workspaceId !== undefined)
        return openWindowChatOn({ route: elsewhere.route, workspaceId: target.workspaceId, agentId: target.id })
      if (elsewhere !== null) {
        away('openChat')
        return false
      }
      if (target.workspaceId !== undefined)
        return openWindowChat({ workspaceId: target.workspaceId, agentId: target.id })
      unnamed('openChat')
      return false
    },
    openFile: (file) => {
      if (elsewhere !== null) {
        away('openFile')
        return false
      }
      if (file.workspaceId === undefined) {
        unnamed('openFile')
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
    warn,
  })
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

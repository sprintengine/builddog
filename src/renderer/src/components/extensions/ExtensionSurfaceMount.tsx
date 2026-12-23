import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react'

import { copy } from '../../../../shared/copy'
import { THEME_TOKENS } from '../../../../../packages/extension-sdk/src/index'
import { desktopExtensionFrameUrl, EXTENSION_FRAME_HOST_PATH_PREFIX } from '../../../../shared/extension-frames'
import { isBuiltInTheme } from '../../../../shared/app-theme'
import { extensionSurfaceId } from '../../../../shared/modules/extension-ids'
import type { ExtensionSurfacePoint } from '../../../../shared/modules/third-party-manifest'
import { sanitizeEntryMessage } from '../../../../shared/modules/entry-messages'
import {
  createExtensionFrameHost,
  frameShownToPerson,
  readWindowFrameTheme,
  type ExtensionFrameDocumentChannel,
} from '../../modules/extension-frame-host'
import type { StudioExtensionCallAnswer } from '../../../../../packages/studio-protocol/src/public'
import type { ExtensionEditorPort } from '../../modules/extension-editor-controller'
import {
  extensionSurfacesVersion,
  getExtensionSurface,
  recordReadiness,
  subscribeExtensionSurfaces,
  type LoadedExtensionSurface,
} from '../../modules/extension-surfaces'
import { clientSupports } from '../../clientCapabilities'
import {
  holdMachineFrameStudio,
  notForAnotherMachine,
  windowFrameStudio,
  type ExtensionFrameStudio,
} from '../../studio/extensionFrameStudio'
import { focusWindowChat, focusWindowTab, windowLayerOfChat } from '../../modules/window-tab-focus'
import { showToast } from '../../store/toastStore'
import { quoteInChat, showInChat } from '../panels/agentChat/chatDelivery'
import { usePaneChat } from '../panels/agentChat/paneChat'
import { onPanelOpenArgs, takePanelOpenArgs } from '../../modules/extension-panel-args'
import { followEditorTypography } from '../../modules/extension-editor-typography'
import { giveExtensionFrameFocus, holdExtensionFrameFocusGuard } from '../../modules/extension-frame-focus'
import { attachDoorNavFrame, selectDoorNavRow, setDoorNav } from '../../modules/door-nav'
import { EmptyState } from '../ui/EmptyState'
import { useOptionalConfirmDialog } from '../ui/ConfirmDialog'
import { createExtensionOpener } from './extensionOpener'
import { SurfaceDoorPane } from './surfaces/SurfaceDoorPane'
import { SurfacePanelPane } from './surfaces/SurfacePanelPane'

// One extension surface (a pane tab, a door, a settings section, a custom editor), drawn in a
// sandboxed frame of its own: `allow-scripts` and nothing else, so its code
// runs in an opaque origin with no reach into this window. Its document comes
// from the window's Studio (`extension.frame`); a desktop window stages it
// with its shell (`studio-ext://frame/<hash>`), a browser tab loads it inside
// Studio's wrapper document (`ext-frame-host/<hash>`), whose policy admits
// that one document and nothing else, so the frame cannot navigate anywhere. The frame's host calls go
// through the bridge (extension-frame-host.ts) to that Studio, which checks
// each as the extension and as this window's connection.

/** A custom editor's link to the window's document session (extension-editor-controller.ts). */
export type ExtensionEditorLink = {
  document: ExtensionFrameDocumentChannel
  /** The frame's document is built: the session reads, saves and reaches the frame through `port`. */
  open(port: ExtensionEditorPort): void
  /** The frame is listening for its document. */
  frameReady(): void
  /** The frame closed, or is about to be drawn again. */
  close(): void
  /** True when the frame may be drawn again now: it handed over what it held. */
  beforeRedraw(): Promise<boolean>
}

type ExtensionSurfaceMountProps = {
  extensionKey: string
  point: ExtensionSurfacePoint
  id: string
  /** The workspace a panel or custom editor was opened in. */
  workspaceId?: string
  /**
   * The pane tab a panel is drawn in: what it was opened with is kept for
   * that tab (extension-panel-args.ts) until the panel takes it, in `hello`
   * when its frame starts or as `open` while it runs, once for each open.
   */
  paneTabId?: string
  /** A custom editor's document session. */
  editor?: ExtensionEditorLink
  className?: string
  /** Drawn under the frame's title for assistive tech: a custom editor names its file. */
  title?: string
  /** The pane's chat is on another machine: a panel this window does not run is asked of that machine. */
  remotePane?: boolean
  /** A surface of an extension that the chat's machine runs, drawn here from that machine's Studio. */
  machine?: MachineSurface
  /** The page of one server of a door that the window joins from several (JoinedFrameDoor.tsx). */
  joinedNav?: JoinedFrameNav
}

/**
 * The page of one server of a frame door whose worker sets its sidebar list,
 * which the window joins from every server (joined-frame-doors.ts). The page
 * hears what the person did with the joined list under `navId`. Its own
 * `studio.nav.set` and `studio.nav.select` only say which row it shows, which
 * `follow` hands the join: the rows come from the worker. `chosen` is the
 * row that the join holds as chosen on this server, which the page is told
 * when it is drawn.
 */
export type JoinedFrameNav = { navId: string; follow(selected: string | null): void; chosen(): string | null }

/**
 * A surface of an extension that another machine runs: a panel for a chat
 * there, or a door of a WSL distribution's or an SSH machine's server that
 * stands on this window's rail (machine-doors.tsx).
 */
export type MachineSurface = {
  studio: ExtensionFrameStudio
  /** Its title, as that machine's extension.json gives it. */
  title: string
  /** A panel's chat's id on that machine: what the frame's calls name as their workspace. A door has none. */
  chatId?: string
  /** A door that lists its navigation in the sidebar: the id that this window keeps its list by. */
  navSurfaceId?: string
  /** Open another door of the same extension on that machine, as this window registered it. */
  openDoor?: (doorId: string) => boolean
}

const DRAW_FAILED = copy.extensions.extensionSurfaceMount.theExtensionCouldNotDraw
const LEFT_ITS_DOCUMENT = copy.extensions.extensionSurfaceMount.itTriedToLoadAnother

const now = () => performance.timeOrigin + performance.now()

/**
 * A surface panel (`ui: "surface"`) is drawn from what its worker sends,
 * through the surface reader, and never in a frame. A panel in a pane whose
 * chat is on another machine is that machine's, even when this window's
 * Studio runs an extension of the same name: that machine says what it is.
 */
export function ExtensionSurfaceMount(props: ExtensionSurfaceMountProps): ReactElement {
  useSyncExternalStore(subscribeExtensionSurfaces, extensionSurfacesVersion, extensionSurfacesVersion)
  if (props.machine) return <FrameSurfaceMount {...props} />
  const panel = props.point === 'panels' && props.workspaceId !== undefined
  if (panel && props.remotePane === true) return <MachinePanelMount {...props} />
  const loaded = getExtensionSurface(props.extensionKey, props.point, props.id)
  // A panel that draws its own page, in a window that does not draw frames.
  if (loaded?.desktopOnly) return <EmptyState title={copy.extensions.extensionSurfaceMount.desktopOnly} />
  if (panel && loaded?.contribution.ui === 'surface') return <SurfacePanelMount {...props} loaded={loaded} />
  if (props.point === 'doors' && loaded?.contribution.ui === 'surface')
    return (
      <div className={['relative h-full min-h-0 w-full', props.className ?? ''].join(' ')}>
        <SurfaceDoorPane
          extensionKey={props.extensionKey}
          doorId={props.id}
          host={loaded.host}
          merge={'merge' in loaded.contribution ? (loaded.contribution.merge ?? null) : null}
          {...(loaded.extension ? { extensionName: loaded.extension.name } : {})}
        />
      </div>
    )
  return <FrameSurfaceMount {...props} />
}

function SurfacePanelMount(props: ExtensionSurfaceMountProps & { loaded?: LoadedExtensionSurface }): ReactElement {
  const { loaded } = props
  return (
    <div className={['relative h-full min-h-0 w-full', props.className ?? ''].join(' ')}>
      <SurfacePanelPane
        extensionKey={props.extensionKey}
        panelId={props.id}
        workspaceId={props.workspaceId!}
        {...(props.paneTabId ? { paneTabId: props.paneTabId } : {})}
        {...(loaded ? { host: loaded.host } : {})}
        {...(loaded?.extension ? { extensionName: loaded.extension.name } : {})}
      />
    </div>
  )
}

/**
 * A panel in a pane whose chat is on another machine: that machine's
 * extension.json says what kind it is. A panel that draws its own page is
 * drawn in a frame here, from that machine's Studio, where the window stages
 * frames in its shell. Any other panel is asked of that machine as a surface
 * panel.
 */
function MachinePanelMount(props: ExtensionSurfaceMountProps): ReactElement | null {
  const chat = usePaneChat(props.workspaceId!)
  const route = chat.environment?.route ?? null
  const name = chat.environment?.name ?? null
  const [machine, setMachine] = useState<MachineSurface | 'surface' | null>(null)
  useEffect(() => {
    setMachine(null)
    if (route === null || name === null || !clientSupports('extension-frame-staging')) {
      setMachine('surface')
      return
    }
    let ended = false
    const studio = holdMachineFrameStudio({ route, name })
    studio.client
      .then((client) => client.request('extension.contributions', {}))
      .then(
        (result) => {
          const extension = result.extensions.find((each) => each.id === props.extensionKey)
          const panel = extension?.extension.contributes.panels.find((each) => each.id === props.id)
          if (!ended)
            setMachine(
              panel && panel.ui !== 'surface' ? { studio, title: panel.title, chatId: chat.chatId } : 'surface',
            )
        },
        () => {
          if (!ended) setMachine('surface')
        },
      )
    return () => {
      ended = true
      studio.release()
    }
  }, [route, name, chat.chatId, props.extensionKey, props.id])
  if (machine === null) return null
  // A surface panel is asked of that machine. An extension of the same name
  // here opens its links and files, as it did before.
  if (machine === 'surface')
    return <SurfacePanelMount {...props} loaded={getExtensionSurface(props.extensionKey, props.point, props.id)} />
  return <FrameSurfaceMount {...props} machine={machine} />
}

function FrameSurfaceMount({
  extensionKey,
  point,
  id,
  workspaceId,
  paneTabId,
  editor,
  className,
  title,
  machine,
  joinedNav,
}: ExtensionSurfaceMountProps): ReactElement {
  // Read when the frame opens, not a reason to open it again.
  const editorRef = useRef(editor)
  editorRef.current = editor
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  // What the frame's `load` does: set by the effect for the frame it opened.
  const onFrameLoad = useRef<() => void>(() => undefined)
  // `wrapped`: a browser tab's frame sits in Studio's wrapper document
  // (`/ext-frame-host/<hash>`), whose policy lets the frame load its own
  // document and nothing else. The extension's window is the wrapper's child.
  const [src, setSrc] = useState<{ url: string; wrapped: boolean } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // Bumped to draw the surface again: its document was built before the
  // extension's access grew (`frame_outdated`).
  const [generation, setGeneration] = useState(0)
  // Re-read when the set changes: a surface whose extension was uninstalled
  // or lost its approval is gone, and its frame with it.
  useSyncExternalStore(subscribeExtensionSurfaces, extensionSurfacesVersion, extensionSurfacesVersion)
  // Another machine's frame is that machine's alone. Nothing of an extension
  // of the same name here is used.
  const loaded = machine ? undefined : getExtensionSurface(extensionKey, point, id)
  const containerRef = useRef<HTMLDivElement | null>(null)
  // A frame takes keyboard focus only on the person's gesture toward it.
  useEffect(() => holdExtensionFrameFocusGuard(), [])
  // Where the question before opening a link is asked: read when a link opens, not a reason to draw the frame again.
  const dialogs = useOptionalConfirmDialog()
  const dialogsRef = useRef(dialogs)
  dialogsRef.current = dialogs

  const studio = machine?.studio ?? windowFrameStudio
  // What the frame's calls name as their workspace: the chat's own id on its machine.
  const frameWorkspaceId = machine ? machine.chatId : workspaceId

  useEffect(() => {
    // Its extension went (killed, no longer approved, uninstalled).
    if (!loaded && !machine) return
    const openedAt = now()
    let closed = false
    let readyAt: number | null = null
    let paintAt: number | null = null
    setSrc(null)
    setFailure(null)
    const fail = (error: unknown) => {
      if (closed) return
      const message = sanitizeEntryMessage(error instanceof Error ? error.message : String(error), DRAW_FAILED)
      setFailure(message)
      // A custom editor stops waiting on a frame that failed: leaving it, or
      // saving, never hangs on a flush nobody will answer.
      editorRef.current?.close()
    }
    const host = loaded?.host
    // A web address that the frame opens is asked of the person first, as a
    // surface panel's is. Closing the surface withdraws a question still open.
    const closing = new AbortController()
    const openLink = createExtensionOpener({
      extensionKey,
      extensionName: loaded?.extension?.name ?? extensionKey,
      dialog: () => dialogsRef.current,
      // Another machine's frame has no host here: the window's own link path opens it.
      openWeb: async (url) =>
        host ? (await host.openExternal(url)).ok : ((await window.api?.openExternal?.(url))?.ok ?? false),
      // A frame's `links.open` takes web addresses alone (extension-frame-host.ts), so no mail address reaches here.
      openMail: () => undefined,
      signal: closing.signal,
    })
    // A desktop window stages the document with its shell; a browser tab,
    // whose `window.api` has the member and refuses it, loads it from its Studio.
    const stagesInShell = clientSupports('extension-frame-staging')
    // A frame leaves its document only to go nowhere: the desktop shell and a
    // tab's wrapper refuse the navigation before any request leaves. Should
    // one still unload it, the bootstrap says so first (`leaving`), and a
    // second load of its document is the backstop: the page now there would
    // inherit the bridge, so Studio closes the surface.
    const left = () => {
      if (closed) return
      bridge.dispose()
      fail(new Error(LEFT_ITS_DOCUMENT))
    }
    let loads = 0
    const documentLoaded = () => {
      loads += 1
      if (loads >= 2) left()
    }
    let wrapped = false
    onFrameLoad.current = () => {
      if (!wrapped) return documentLoaded()
      // The wrapper's own load waits for the frame inside it, which has loaded once.
      const inner = frameRef.current?.contentDocument?.querySelector('iframe')
      if (!inner) return left()
      documentLoaded()
      inner.addEventListener('load', documentLoaded)
    }
    const surfaceWindow = (): Window | null => {
      const outer = frameRef.current?.contentWindow ?? null
      return wrapped ? ((outer?.frames[0] as Window | undefined) ?? null) : outer
    }
    let frameHash = ''
    const call = async (method: string, params: unknown): Promise<StudioExtensionCallAnswer> => {
      const answer = await studio.call({ moduleId: extensionKey, frame: frameHash, method, params })
      if (answer.ok || answer.code !== 'frame_outdated') return answer
      // Drawn before the extension's access grew: draw it again from the
      // extension as it is now, once a custom editor handed over its edits.
      if (!closed && (!link || (await link.beforeRedraw()))) {
        if (!closed) setGeneration((value) => value + 1)
      }
      return { ok: false, code: 'unavailable', message: answer.message }
    }
    const link = editorRef.current
    // A door that lists its navigation in the sidebar keeps its list in the
    // window (door-nav.ts), by its surface id, and hears it used.
    // Another machine's door is kept by the id that this window gave it, so
    // that an extension of the same name here keeps a list of its own.
    const navDoor = joinedNav
      ? joinedNav.navId
      : machine
        ? (machine.navSurfaceId ?? null)
        : point === 'doors' && (loaded?.contribution as { sidebar?: boolean } | undefined)?.sidebar === true
          ? extensionSurfaceId(extensionKey, id)
          : null
    // Brings a chat that the frame names to the front, and answers the layer it is shown as. Another machine's
    // frame knows its chat by that machine's id; the tab is this window's.
    const reachChat = (chat: { workspaceId: string; id: string }): string | null => {
      if (!host) return workspaceId ? focusWindowChat({ workspaceId, agentId: chat.id }) : null
      return host.focusTab({ ...chat, kind: 'chat' }) ? windowLayerOfChat(chat.workspaceId) : null
    }
    const bridge = createExtensionFrameHost({
      source: surfaceWindow,
      post: (message) => surfaceWindow()?.postMessage(message, '*'),
      ...(frameWorkspaceId ? { workspaceId: frameWorkspaceId } : {}),
      ...(point === 'panels' && paneTabId ? { args: () => takePanelOpenArgs(paneTabId) } : {}),
      ...(link ? { document: link.document, onFrameReady: () => link.frameReady() } : {}),
      clientKind: stagesInShell ? 'desktop' : 'web',
      // The surface as the person sees it: its own box.
      shown: () => frameShownToPerson(containerRef.current),
      // The person's activation, while the keyboard is in its frame (the
      // outer one, when it is wrapped).
      activated: () =>
        navigator.userActivation?.isActive === true &&
        frameRef.current !== null &&
        document.activeElement === frameRef.current,
      call,
      client: {
        toast: (params) => {
          if (host)
            host.toast({
              tone: params.tone as never,
              message: String(params.message ?? ''),
              ...(typeof params.detail === 'string' ? { detail: params.detail } : {}),
            })
          else
            showToast({
              tone: params.tone as never,
              title: String(params.message ?? ''),
              ...(typeof params.detail === 'string' ? { description: params.detail } : {}),
            })
        },
        chatDraft: (params) =>
          host
            ? host.openChat({
                workspaceId: String(params.workspaceId ?? ''),
                prompt: String(params.prompt ?? ''),
                ...(typeof params.name === 'string' ? { name: params.name } : {}),
              })
            : notForAnotherMachine(),
        // A door opens a door of its own extension on its own machine: here,
        // or on the WSL or SSH server whose doors this window shows.
        openDoor: (door) =>
          host ? host.openGlobalSurface(extensionSurfaceId(extensionKey, door)) : (machine?.openDoor?.(door) ?? false),
        ...(joinedNav
          ? {
              nav: {
                // The rows are the worker's. The page says only which row it shows.
                set: (nav) => {
                  if (nav.selected) joinedNav.follow(nav.selected)
                },
                select: (row) => joinedNav.follow(row),
              },
            }
          : navDoor
            ? {
                nav: {
                  set: (nav) => setDoorNav(navDoor, nav),
                  select: (row) => selectDoorNavRow(navDoor, row),
                },
              }
            : {}),
        // Another machine's frame knows its chat by that machine's id; the tab is this window's.
        focusTab: (input) =>
          host ? host.focusTab(input) : workspaceId ? focusWindowTab({ ...input, workspaceId }) : false,
        showChatItem: ({ item, ...chat }) => showInChat(() => reachChat(chat), chat.id, item),
        quoteInChat: ({ text, ...chat }) => quoteInChat(() => reachChat(chat), chat.id, text),
        openLink,
        // The editor's typography is this window's own, and so is hearing the
        // extension's Settings values change (any writer, through its Studio);
        // the rest are its Studio's stream.
        followStudioEvent: (event, deliver) =>
          event === 'editor.typography.changed'
            ? followEditorTypography(deliver)
            : event === 'settings.changed'
              ? studio.onSettingsChanged((moduleId) => {
                  if (moduleId === null || moduleId === extensionKey) deliver({})
                })
              : studio.onStudioEvents(extensionKey, event, deliver),
      },
      theme: () => readWindowFrameTheme(THEME_TOKENS),
      onReady: (at) => {
        if (readyAt !== null) return
        readyAt = at
        recordReadiness({
          key: extensionKey,
          point,
          id,
          ms: Math.max(0, at - openedAt),
          ...(paintAt !== null ? { paintMs: Math.max(0, paintAt - openedAt) } : {}),
        })
      },
      onPaint: (at) => {
        paintAt ??= at
      },
      onFailed: fail,
      onLeaving: left,
    })
    const receive = (event: MessageEvent) => bridge.receive(event)
    window.addEventListener('message', receive)
    // The window's theme moves with attributes on <html>: send the frame the new one.
    const themes = new MutationObserver(() => bridge.sendTheme())
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-mode', 'class'],
    })
    const stopEvents = studio.onEvents(extensionKey, (event) => bridge.push(event.topic, event.payload))
    // The "New …" row and a row's menu are the person turning to the door, which
    // usually answers with a field or a dialog, so the frame gets the keyboard.
    // A pressed row does not: the arrow keys keep walking the sidebar.
    const detachNav = navDoor
      ? attachDoorNavFrame(
          navDoor,
          (event, payload) => {
            bridge.nav(event, payload)
            if (event !== 'nav.select' && frameRef.current) giveExtensionFrameFocus(frameRef.current)
          },
          joinedNav?.chosen(),
        )
      : null
    // Opened again while it runs, by the worker or an agent: the panel hears what with.
    const stopOpens = point === 'panels' && paneTabId ? onPanelOpenArgs(paneTabId, (args) => bridge.open(args)) : null
    // The frame's first paint uses the built-in theme that the server knows by
    // name. An extension's theme is not one of them, so the frame starts from
    // the base for its scheme, and the theme message then brings the colours.
    const shown = document.documentElement.getAttribute('data-theme') ?? undefined
    const theme =
      shown && isBuiltInTheme(shown) ? shown : (document.documentElement.getAttribute('data-mode') ?? undefined)
    void studio
      .frame({ moduleId: extensionKey, point, id, ...(theme ? { theme } : {}) })
      .then(async (document) => {
        frameHash = document.hash
        if (!closed)
          link?.open({
            call,
            sendDocument: (next) => bridge.sendDocument(next),
            requestFlush: (flush) => bridge.requestFlush(flush),
          })
        const stage = stagesInShell ? window.api?.stageExtensionFrame : undefined
        if (stage) {
          if (!(await stage(document.hash, document.html)))
            throw new Error(copy.extensions.extensionSurfaceMount.thisWindowCouldNotHold)
          return { url: desktopExtensionFrameUrl(document.hash), wrapped: false }
        }
        // Another machine's frame is staged in a desktop window's shell, or not drawn.
        if (machine) throw new Error(copy.extensions.extensionSurfaceMount.thisWindowCouldNotHold)
        // Relative to the page, as the tab reaches its Studio (web/webLocation.ts).
        wrapped = true
        return {
          url: new URL(`.${EXTENSION_FRAME_HOST_PATH_PREFIX}${document.hash}`, window.location.href).toString(),
          wrapped: true,
        }
      })
      .then((next) => {
        if (!closed) setSrc(next)
      }, fail)
    return () => {
      closed = true
      closing.abort()
      link?.close()
      themes.disconnect()
      bridge.dispose()
      window.removeEventListener('message', receive)
      stopEvents()
      detachNav?.()
      stopOpens?.()
    }
  }, [
    loaded,
    machine,
    joinedNav,
    studio,
    frameWorkspaceId,
    extensionKey,
    point,
    id,
    workspaceId,
    paneTabId,
    generation,
  ])

  if (!loaded && !machine) {
    return (
      <EmptyState
        title={copy.extensions.extensionSurfaceMount.notAvailableHere}
        body={copy.extensions.extensionSurfaceMount.unavailableBody}
      />
    )
  }
  return (
    <div ref={containerRef} className={['relative h-full min-h-0 w-full', className ?? ''].join(' ')}>
      {failure ? <EmptyState title={DRAW_FAILED} body={failure} /> : null}
      {src && !failure ? (
        <iframe
          key={src.url}
          ref={frameRef}
          src={src.url}
          onLoad={() => onFrameLoad.current()}
          // The wrapper is Studio's own document, which runs no script (its
          // policy); the extension's frame inside it carries the sandbox.
          {...(src.wrapped ? {} : { sandbox: 'allow-scripts' })}
          title={title ?? machine?.title ?? loaded?.contribution.title}
          data-extension={extensionKey}
          data-extension-surface={`${point}/${id}`}
          className="block h-full w-full border-0"
        />
      ) : null}
    </div>
  )
}

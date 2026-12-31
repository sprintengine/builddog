import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

import {
  BROWSER_CLEAR_SELECTION_CHANNEL,
  BROWSER_PICK_CANCELLED_CHANNEL,
  BROWSER_PICK_START_CHANNEL,
  BROWSER_PICK_STOP_CHANNEL,
  BROWSER_PICKED_CHANNEL,
  BROWSER_SELECTION_CHANNEL,
  BROWSER_QUOTE_KEY_CHANNEL,
  BROWSER_SELECTION_MOVED_CHANNEL,
  BROWSER_TAKE_QUOTE_KEYS_CHANNEL,
  BROWSER_WEBPREFERENCES,
  type BrowserCaptureInput,
  type BrowserConfig,
  type BrowserHostKey,
  type BrowserPageSelection,
  type BrowserPickedElement,
  type BrowserTabState,
} from '../../../../../../shared/browser'
import {
  normalizeBrowserViewport,
  DEFAULT_BROWSER_DEVICE_PRESET_ID,
  fitViewportScale,
  guestLayoutSize,
  presetViewport,
  type BrowserViewport,
} from '../../../../../../shared/browser-devices'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import type { EmbeddedWebviewElement, WebviewIpcMessageEvent } from '../../../../types/webview'
import { showToast } from '../../../../store/toastStore'
import { AgentPill, IconButton, OverflowMenu, Tooltip } from '../../../ui'
import { ContextMenu, MenuItem } from '../../../ui/ContextMenu'
import { BrowserDeviceToolbar } from './BrowserDeviceToolbar'
import { BrowserStartPage } from './BrowserStartPage'
import { BrowserErrorPage } from './BrowserErrorPage'
import { AgentBrowserCursor } from './AgentBrowserCursor'
import { BrowserToolbar, type BrowserToolbarHandle } from './BrowserToolbar'
import { BrowserViewMenu } from './BrowserViewMenu'
import { BrowserRecordingIndicator } from './BrowserRecordingIndicator'
import { useTabRecording } from './useTabRecording'
import { usePaintingTabsStore } from './paintingTabs'
import {
  buildBrowserElementBlock,
  guestBoxOnScreen,
  normalizePageSelection,
  normalizeSelectionPlace,
  normalizePickedElement,
  normalizeQuoteKey,
  pageQuoteOfElement,
  pageQuoteOfSelection,
  readPickTheme,
  sendTextToFocusedAgent,
} from './browserPick'
import { QUOTE_TOKEN_MAX_CHARS, pageQuoteAsMarkdown, quoteToken } from '../../../../../../shared/chat-quotes'
import { deliverPageQuoteToWorkspaceChat, deliverQuoteToWorkspaceChat } from '../../../panels/agentChat/composerHandoff'
import {
  QUOTE_MAX_CHARS,
  type SelectionAnchor,
  type SelectionCitation,
  type WrittenComment,
} from '../../../panels/agentChat/quoteSelection'
import { QuoteBox, type QuoteBoxHandle } from '../../../panels/agentChat/quoteBox'
import { usePaneHost } from '../paneHost'
import { replayGuestFocusAsPress } from './guestPress'
import { copy as appCopy } from '../../../../../../shared/copy'
import { usePaneChat } from '../../../panels/agentChat/paneChat'
import { usePaneFolder } from '../../../panels/agentChat/paneFolder'
import { browserConfig } from './browserConfig'
import { saveBrowserCapture, type SavedCapture } from './saveCapture'

// The browser tab (browser-pane epic): a `<webview>` guest the renderer mounts
// and main drives. The element is created once per tab and never re-keyed —
// its `src` is the tab's remembered URL at mount, and every later navigation
// goes through main (`browserNavigate`), which is also where the state shown
// here comes from (`onBrowserState`). Registration hands main the guest's
// WebContents id on `dom-ready`; main refuses anything that is not a guest of
// this window.
//
// Device emulation is sizing only (epic decision 7): with a viewport set, the
// guest is laid out at that CSS size and CSS-scaled to fit the tab body on a
// `bg.app` canvas behind a 1px frame.
//
// Quoting (agentChat/useChatQuotes): words selected on the page get the
// chat's own comment box, and a pick of the element picker becomes a
// quote too. Either goes to the composer of the chat this pane belongs to as a
// numbered chip, with its comment editor opened under the words or the element
// (composerHandoff.ts). With no chat to take it, an element goes to the
// focused agent terminal's prompt as before, and anything else is copied. The
// picker's right-click menu still copies an element, as a pick once did.
//
const NO_RECENT_URLS: readonly string[] = []
const FILL: BrowserViewport = { mode: 'fill' }
// Electron enables popups when the attribute is present at all. React 19 types it
// as a boolean, but React DOM drops `true` on an attribute it does not know, so
// the string goes through a spread the element's props type does not check.
const WEBVIEW_ALLOW_POPUPS: object = { allowpopups: 'true' }

// Breathing room around a framed viewport, so the frame reads as a device
// on a canvas rather than a page cut off at the edges.
const CANVAS_INSET_PX = 12
const MAX_TITLE_LENGTH = 200
const MAX_URL_LENGTH = 2048

// Replays a chord the guest swallowed as a keydown on this window, so the
// app's own bindings (Primary+W, the palette, the pane toggle) act as if the
// person had typed it into the chrome.
function replayHostKey(key: BrowserHostKey): void {
  const code = key.key.length === 1 ? keyToCode(key.key) : key.key
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: key.key,
      code,
      metaKey: key.meta,
      ctrlKey: key.ctrl,
      altKey: key.alt,
      shiftKey: key.shift,
      bubbles: true,
      cancelable: true,
    }),
  )
}

function keyToCode(key: string): string {
  // not-copy: a KeyboardEvent code that the page's key handlers compare, which no person reads.
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`
  // not-copy: a KeyboardEvent code that the page's key handlers compare, which no person reads.
  if (/^[0-9]$/.test(key)) return `Digit${key}`
  // not-copy: a KeyboardEvent code that the page's key handlers compare, which no person reads.
  if (key === '=' || key === '+') return 'Equal'
  // not-copy: a KeyboardEvent code that the page's key handlers compare, which no person reads.
  if (key === '-') return 'Minus'
  return key
}

// The zoom chords, shared by the guest (via host-key) and the chrome.
function zoomDirectionFor(key: string, primary: boolean): 1 | -1 | 0 | null {
  if (!primary) return null
  if (key === '=' || key === '+') return 1
  if (key === '-') return -1
  if (key === '0') return 0
  return null
}

function InspectGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <path d="M3 3l5 12 1.8-4.7L14.5 8.5 3 3z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M12.5 2.5v2M13.5 3.5h-2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function CameraGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <path
        d="M2.5 5.5A1.5 1.5 0 0 1 4 4h1.5l1-1.5h3l1 1.5H12a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-6z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8.5" r="2.25" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

// The window's own zoom, re-read on `resize`: a zoom step changes the
// window's CSS viewport, so each one arrives as a resize.
function subscribeToWindowZoom(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

function readWindowZoom(): number {
  const zoom: unknown = window.api.getWindowZoomFactor?.()
  return typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : 1
}

/** What came of handing a page quote to the chat. */
type PageQuoteDelivery = 'delivered' | 'no-chat' | 'failed' | 'refused'

type BrowserTabProps = {
  workspaceId: string
  tab: WorkspacePaneTab
  active: boolean
}

export function BrowserTab({ workspaceId, tab, active }: BrowserTabProps) {
  const webviewRef = useRef<EmbeddedWebviewElement | null>(null)
  const toolbarRef = useRef<BrowserToolbarHandle | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [config, setConfig] = useState<BrowserConfig | null>(null)
  const [state, setState] = useState<BrowserTabState | null>(null)
  // An agent's recording of this tab is captured and encoded here, where the
  // guest is (browser.record_start).
  useTabRecording(tab.id, workspaceId)
  // While an agent works in the page it goes on painting out of view, or the
  // agent's screenshots of it would never come.
  const agentWorksIn = state?.controller === 'agent'
  useEffect(() => {
    if (!agentWorksIn) return
    const { begin, end } = usePaintingTabsStore.getState()
    begin(`agent:${tab.id}`, tab.id, workspaceId)
    return () => end(`agent:${tab.id}`)
  }, [agentWorksIn, tab.id, workspaceId])
  const [picking, setPicking] = useState(false)
  // What a pick does: quote the element (a click on the picker), or copy it
  // (the picker's right-click menu).
  const pickModeRef = useRef<'quote' | 'copy'>('quote')
  const [pickMenu, setPickMenu] = useState<{ x: number; y: number } | null>(null)
  // Words selected on the page, as the guest last reported them.
  const [pageSelection, setPageSelection] = useState<BrowserPageSelection | null>(null)
  // The comment box waits while the keyboard is somewhere else in the app,
  // and comes back with the guest's next word about the selection.
  const [pageBlurred, setPageBlurred] = useState(false)
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const windowZoom = useSyncExternalStore(subscribeToWindowZoom, readWindowZoom)
  // The URL the guest starts on. Read once: a later change to the tab record
  // (main reporting a navigation) must not re-navigate the guest.
  const initialSrcRef = useRef(tab.url && tab.url !== 'about:blank' ? tab.url : 'about:blank')
  const registeredRef = useRef(false)
  const updatePaneTab = useWorkspaceStore((s) => s.updatePaneTab)
  const paneHost = usePaneHost()
  const notePaneRecentUrl = useWorkspaceStore((s) => s.notePaneRecentUrl)
  // A stable empty list: a selector minting `[]` per call is a new snapshot
  // every render, which zustand's useSyncExternalStore turns into an update
  // loop (React #185).
  // The route of the chat this tab sits beside, by its address; null for this computer's.
  const chatRoute = usePaneChat(workspaceId).environment?.route ?? null
  // The project's folder, on whichever machine the chat runs on.
  const folderPath = usePaneFolder(workspaceId).folderPath
  const saveCapture = useCallback(
    (input: BrowserCaptureInput): Promise<SavedCapture> => saveBrowserCapture(input, chatRoute, folderPath),
    [chatRoute, folderPath],
  )
  const recentUrls = useWorkspaceStore(
    (s) => chatViewOfWorkspace(s, workspaceId)?.paneState?.recentUrls ?? NO_RECENT_URLS,
  )
  const viewport: BrowserViewport = tab.viewport ?? FILL
  const isPrimary = (event: { metaKey: boolean; ctrlKey: boolean }) =>
    window.api.platform === 'darwin' ? event.metaKey : event.ctrlKey

  useEffect(() => {
    let cancelled = false
    browserConfig(chatRoute).then(
      (next) => {
        if (!cancelled) setConfig(next)
      },
      (error: unknown) => {
        if (!cancelled)
          showToast({
            tone: 'error',
            title: appCopy.workspace.pane.browser.browserTab.theBrowserCouldNotStart,
            ...(chatRoute && error instanceof Error ? { description: error.message } : {}),
          })
      },
    )
    return () => {
      cancelled = true
    }
  }, [chatRoute])

  // Register the guest with main once it exists, and let go when the tab
  // unmounts (the tab closing, or the workspace being torn down).
  useEffect(() => {
    const element = webviewRef.current
    if (!element || !config) return
    const tabId = tab.id
    const register = () => {
      if (registeredRef.current) return
      let webContentsId: number
      try {
        webContentsId = element.getWebContentsId()
      } catch {
        return
      }
      registeredRef.current = true
      void window.api.browserRegister({ tabId, workspaceId, webContentsId }).then((result) => {
        if (result.ok) setState(result.state)
        else {
          registeredRef.current = false
          showToast({
            tone: 'error',
            title: appCopy.workspace.pane.browser.browserTab.theBrowserTabCouldNot,
            description: result.reason,
          })
        }
      })
    }
    // A (re)attach is a new WebContents: forget the old registration so main
    // adopts the new guest instead of driving a dead one.
    const reattach = () => {
      registeredRef.current = false
      register()
    }
    element.addEventListener('dom-ready', register)
    element.addEventListener('did-attach', reattach)
    // The attach may already have happened before this effect ran (the
    // config arrives from a promise, after paint); try once eagerly —
    // getWebContentsId throws until the guest exists, and that is caught.
    register()
    return () => {
      element.removeEventListener('dom-ready', register)
      element.removeEventListener('did-attach', reattach)
      if (registeredRef.current) {
        registeredRef.current = false
        void window.api.browserUnregister(tabId)
      }
    }
  }, [config, tab.id, workspaceId])

  // Main's view of the tab, and the record the strip reads (title, URL,
  // favicon) — written only when the NORMALIZED value changed, so a loading
  // flicker or an over-long title never churns the persisted workspace.
  useEffect(() => {
    return window.api.onBrowserState((next) => {
      if (next.tabId !== tab.id) return
      setState(next)
      const url = next.url === 'about:blank' || next.url.length > MAX_URL_LENGTH ? undefined : next.url
      // A blank page is titled after its address, which names nothing.
      const title = next.title && next.title !== 'about:blank' ? next.title.slice(0, MAX_TITLE_LENGTH) : undefined
      const faviconUrl = next.faviconUrl ?? undefined
      if (url !== tab.url || title !== tab.title || faviconUrl !== tab.faviconUrl) {
        updatePaneTab(workspaceId, tab.id, { url, title, faviconUrl })
      }
      // Recents are documents, not in-page moves: a hash-routed app is one
      // entry, not eight.
      const document = next.documentUrl
      if (document && document !== 'about:blank' && !next.loading && !next.error) {
        notePaneRecentUrl(workspaceId, document)
      }
    })
  }, [notePaneRecentUrl, tab.faviconUrl, tab.id, tab.title, tab.url, updatePaneTab, workspaceId])

  // Chords typed into the guest: Primary+L lands in the address field, the
  // zoom chords zoom this tab, the app-level ones replay on this window.
  useEffect(() => {
    const offFocus = window.api.onBrowserFocusUrl((payload) => {
      if (payload.tabId === tab.id) toolbarRef.current?.focusAddress()
    })
    const offKey = window.api.onBrowserHostKey((payload) => {
      if (payload.tabId !== tab.id) return
      const zoom = zoomDirectionFor(
        payload.key.key,
        window.api.platform === 'darwin' ? payload.key.meta : payload.key.ctrl,
      )
      if (zoom !== null) {
        void window.api.browserZoomStep(tab.id, zoom)
        return
      }
      replayHostKey(payload.key)
    })
    return () => {
      offFocus()
      offKey()
    }
  }, [tab.id])

  // The canvas the framed viewport fits into, with an inset around it.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || viewport.mode === 'fill') return
    const measure = () => {
      const rect = canvas.getBoundingClientRect()
      setCanvasSize({
        width: Math.max(0, rect.width - CANVAS_INSET_PX * 2),
        height: Math.max(0, rect.height - CANVAS_INSET_PX * 2),
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [viewport.mode])

  const navigate = useCallback(
    (url: string) => {
      void window.api.browserNavigate(tab.id, url)
    },
    [tab.id],
  )

  const setViewport = useCallback(
    (next: BrowserViewport) => {
      updatePaneTab(workspaceId, tab.id, { viewport: next.mode === 'fill' ? undefined : next })
    },
    [tab.id, updatePaneTab, workspaceId],
  )

  // browser.resize from an agent: the viewport is renderer-owned state, so main
  // asks this tab to change it rather than changing it.
  useEffect(
    () =>
      window.api.onBrowserViewportRequest((payload) => {
        if (payload.tabId !== tab.id) return
        const next = normalizeBrowserViewport(payload.viewport)
        if (next) setViewport(next)
      }),
    [setViewport, tab.id],
  )

  // ── Inspect ────────────────────────────────────────────────────────────
  // The picker runs in the guest preload; a pick comes back over the webview
  // channel, is cropped by main, and lands at the focused agent's prompt.
  // `webview.send` throws synchronously once the guest is gone (after a
  // renderer crash, before the next load); the picker is best-effort there.
  const sendToGuest = (channel: string, ...args: unknown[]): boolean => {
    try {
      void webviewRef.current?.send(channel, ...args)
      return true
    } catch {
      return false
    }
  }

  const stopPicking = useCallback(() => {
    setPicking(false)
    sendToGuest(BROWSER_PICK_STOP_CHANNEL)
  }, [])

  const startPicking = useCallback(
    (mode: 'quote' | 'copy' = 'quote') => {
      const element = webviewRef.current
      if (!element || !config?.preloadUrl) {
        showToast({ tone: 'warn', title: appCopy.workspace.pane.browser.browserTab.inspectIsNotAvailableIn })
        return
      }
      if (!sendToGuest(BROWSER_PICK_START_CHANNEL, readPickTheme())) return
      pickModeRef.current = mode
      setPageSelection(null)
      setPicking(true)
      element.focus()
    },
    [config?.preloadUrl],
  )

  // ── Quote ──────────────────────────────────────────────────────────────
  // A box in the guest's viewport, on screen: where a quote's comment editor
  // opens, under the words or the element it quotes.
  const onScreen = useCallback(
    (
      box: { left: number; top: number; right: number; bottom: number },
      viewport: { width: number; height: number },
    ): SelectionAnchor | null => {
      const frame = webviewRef.current?.getBoundingClientRect()
      if (!frame || frame.width <= 0 || frame.height <= 0) return null
      return guestBoxOnScreen(box, viewport, frame)
    },
    [],
  )

  // Into the chat the pane belongs to. A pane out in a window of its own has
  // no chat drawn beside it: the quote goes to the window that holds the chat,
  // the way the diff window's "Add to chat" does, as its token alone. What
  // came of it: taken, no chat to take it, a hand-off that failed on the way,
  // or a quote that is too long to carry or that the chat has no room for,
  // which has already been said.
  const deliverPageQuote = useCallback(
    async (
      citation: SelectionCitation,
      anchor: SelectionAnchor | null,
      written?: WrittenComment,
    ): Promise<PageQuoteDelivery> => {
      if (paneHost === 'pop-out') {
        const token = quoteToken({ ...citation, n: 1, comment: written?.comment ?? '' })
        if (token.length > QUOTE_TOKEN_MAX_CHARS) {
          showToast({
            tone: 'neutral',
            title: appCopy.panels.agentChat.useChatQuotes.selectionTooLongToQuote,
            description: appCopy.panels.agentChat.useChatQuotes.selectAShorterPassage,
          })
          return 'refused'
        }
        const result = await window.api.sendDiffToChat({ workspaceId, text: token }).catch(() => null)
        if (!result || result.refused) return 'failed'
        if (result.noRoom) {
          showToast({
            tone: 'neutral',
            title: appCopy.panels.agentChat.useChatQuotes.selectionTooLongToQuote,
            description: appCopy.panels.agentChat.useChatQuotes.noRoomLeftInThe,
          })
          return 'refused'
        }
        return result.accepted ? 'delivered' : 'no-chat'
      }
      const taken = deliverPageQuoteToWorkspaceChat(workspaceId, citation, anchor, written)
      return taken === null ? 'no-chat' : taken === false ? 'refused' : 'delivered'
    },
    [paneHost, workspaceId],
  )

  // A quote that could not be handed to the chat is copied with its page, and
  // the toast says why: there is no chat, or the hand-off failed.
  const copyPageQuote = useCallback(
    async (citation: SelectionCitation, delivery: 'no-chat' | 'failed', comment = '') => {
      await window.api.clipboardWriteText(pageQuoteAsMarkdown({ quote: citation.quote, comment, page: citation.page! }))
      showToast({
        tone: 'neutral',
        title: appCopy.workspace.pane.browser.browserTab.quoteCopied,
        description:
          delivery === 'failed'
            ? appCopy.workspace.pane.browser.browserTab.theChatCouldNotTake
            : appCopy.workspace.pane.browser.browserTab.thereIsNoChatHere,
      })
    },
    [],
  )

  // The comment box under words selected on the page. It takes no keyboard from
  // the page as it opens, so the guest hands on the keys that are the box's
  // (browser-guest.ts). Once it has the keyboard it keeps the words that it
  // opened for, whatever becomes of them on the page.
  const quoteBoxRef = useRef<QuoteBoxHandle | null>(null)
  const [writingOn, setWritingOn] = useState<{ selection: BrowserPageSelection; anchor: SelectionAnchor } | null>(null)
  // The box closes once its words are in the chat, or copied where they could
  // not go there. A chat that has no room for them leaves it open.
  const quotePageSelection = async (
    selection: BrowserPageSelection,
    anchor: SelectionAnchor,
    written: WrittenComment,
  ): Promise<boolean> => {
    const citation = pageQuoteOfSelection(selection)
    const delivery = await deliverPageQuote(citation, anchor, written)
    if (delivery === 'refused') return false
    closeQuoteBox()
    if (delivery === 'delivered') sendToGuest(BROWSER_CLEAR_SELECTION_CHANNEL)
    else void copyPageQuote(citation, delivery, written.comment)
    return true
  }
  const closeQuoteBox = () => {
    setPageSelection(null)
    setWritingOn(null)
  }

  const handlePicked = useCallback(
    async (picked: BrowserPickedElement) => {
      setPicking(false)
      const mode = pickModeRef.current
      pickModeRef.current = 'quote'
      if (mode === 'quote') {
        const box = {
          left: picked.rect.x,
          top: picked.rect.y,
          right: picked.rect.x + picked.rect.width,
          bottom: picked.rect.y + picked.rect.height,
        }
        const citation = pageQuoteOfElement(picked)
        const delivery = await deliverPageQuote(citation, onScreen(box, picked.viewport))
        if (delivery === 'delivered' || delivery === 'refused') return
        // A chat that is there but could not be reached is still where the
        // person meant it to go: the quote is copied for them to paste.
        if (delivery === 'failed') return void (await copyPageQuote(citation, delivery))
      }
      let screenshotPath: string | null = null
      if (folderPath) {
        const capture = await saveCapture({ tabId: tab.id, rect: picked.rect, kind: 'element' })
        if (capture.ok) screenshotPath = capture.path
      }
      const block = buildBrowserElementBlock(picked, screenshotPath)
      if (mode === 'copy') {
        await window.api.clipboardWriteText(block)
        showToast({
          tone: 'good',
          title: appCopy.workspace.pane.browser.browserTab.elementCopied,
          description: picked.selector,
        })
        return
      }
      // No chat to quote into: the focused agent terminal's prompt, else the clipboard.
      const sent = await sendTextToFocusedAgent(workspaceId, block)
      if (sent.ok) {
        showToast({
          tone: 'good',
          title: appCopy.workspace.pane.browser.browserTab.elementSentToTheAgent,
          description: picked.selector,
        })
        return
      }
      await window.api.clipboardWriteText(block)
      showToast({
        tone: 'neutral',
        title: appCopy.workspace.pane.browser.browserTab.elementCopied,
        description:
          sent.reason === 'no_agent'
            ? appCopy.workspace.pane.browser.browserTab.noAgentIsFocused
            : appCopy.workspace.pane.browser.browserTab.theFocusedAgentHasNo,
      })
    },
    [copyPageQuote, deliverPageQuote, onScreen, tab.id, workspaceId, folderPath, saveCapture],
  )

  useEffect(() => {
    const element = webviewRef.current
    if (!element) return
    const onMessage = (event: Event) => {
      const message = event as WebviewIpcMessageEvent
      if (message.channel === BROWSER_PICKED_CHANNEL) {
        // The page owns the guest's world; nothing it reports is trusted as-is.
        const payload = normalizePickedElement(message.args[0])
        if (payload) void handlePicked(payload)
        else setPicking(false)
      } else if (message.channel === BROWSER_PICK_CANCELLED_CHANNEL) {
        pickModeRef.current = 'quote'
        setPicking(false)
      } else if (message.channel === BROWSER_SELECTION_CHANNEL) {
        // The page's word too: re-typed and capped before it is offered.
        setPageSelection(normalizePageSelection(message.args[0]))
        setPageBlurred(false)
      } else if (message.channel === BROWSER_SELECTION_MOVED_CHANNEL) {
        // A scroll moved the words: the same selection, somewhere else.
        const place = normalizeSelectionPlace(message.args[0])
        if (place) setPageSelection((current) => (current ? { ...current, ...place } : current))
        setPageBlurred(false)
      } else if (message.channel === BROWSER_QUOTE_KEY_CHANNEL) {
        const box = quoteBoxRef.current
        const key = normalizeQuoteKey(message.args[0])
        if (key === 'quote') box?.quote()
        else if (key === 'close') box?.dismiss()
        else if (key) box?.type(key.text)
      }
    }
    const onBlur = () => setPageBlurred(true)
    element.addEventListener('ipc-message', onMessage)
    element.addEventListener('blur', onBlur)
    return () => {
      element.removeEventListener('ipc-message', onMessage)
      element.removeEventListener('blur', onBlur)
    }
  }, [handlePicked, config])

  // A click into the page closes whatever menu is open, as a click anywhere
  // else in the app does (guestPress.ts).
  useEffect(() => {
    const element = webviewRef.current
    if (!element) return
    return replayGuestFocusAsPress(element)
  }, [config])

  // A new document tears the picker down: the guest's overlay went with the
  // old one, and the host un-presses to match. Keyed on the committed
  // document, not `loading` — a lazy iframe flips `loading` without replacing
  // the page the person is picking from.
  const documentUrl = state?.documentUrl
  const pickingDocumentRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!picking) {
      pickingDocumentRef.current = undefined
      return
    }
    if (pickingDocumentRef.current === undefined) pickingDocumentRef.current = documentUrl
    else if (pickingDocumentRef.current !== documentUrl) stopPicking()
  }, [documentUrl, picking, stopPicking])

  // Words selected on a page are gone with it.
  useEffect(() => setPageSelection(null), [documentUrl])

  // ── Screenshot ─────────────────────────────────────────────────────────
  const capturePage = useCallback(
    async (intent: 'copy' | 'save' | 'send') => {
      if (intent === 'copy') {
        const result = await window.api.browserCopyScreenshot(tab.id)
        showToast(
          result.ok
            ? { tone: 'good', title: appCopy.workspace.pane.browser.browserTab.screenshotCopied }
            : {
                tone: 'error',
                title: appCopy.workspace.pane.browser.browserTab.screenshotFailed,
                description: result.message,
              },
        )
        return
      }
      if (!folderPath) {
        showToast({ tone: 'warn', title: appCopy.workspace.pane.browser.browserTab.openAProjectFolderTo })
        return
      }
      const result = await saveCapture({ tabId: tab.id, kind: 'screenshot' })
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: appCopy.workspace.pane.browser.browserTab.screenshotFailed,
          description: result.message,
        })
        return
      }
      const fileName = result.path.split(/[\\/]/u).pop() ?? result.path
      if (intent === 'save') {
        showToast({
          tone: 'good',
          title: appCopy.workspace.pane.browser.browserTab.screenshotSaved,
          description: fileName,
        })
        return
      }
      // not-copy: a turn sent to the focused agent as its input, which the agent reads rather than a person.
      const words = `Look at the screenshot at ${result.path}`
      // A terminal's prompt, or else the composer of the chat beside the page.
      // A pane out in a window of its own has no composer beside it: the words
      // go to the window that holds the chat, as a quote's do.
      const toComposer = async (): Promise<boolean> => {
        if (paneHost !== 'pop-out') return Boolean(deliverQuoteToWorkspaceChat(workspaceId, words))
        const handed = await window.api.sendDiffToChat({ workspaceId, text: words }).catch(() => null)
        return handed?.accepted === true && !handed.refused
      }
      const sent = await sendTextToFocusedAgent(workspaceId, words)
      if (sent.ok || (await toComposer()))
        showToast({
          tone: 'good',
          title: appCopy.workspace.pane.browser.browserTab.screenshotSentToTheAgent,
          description: fileName,
        })
      else {
        await window.api.clipboardWriteText(result.path)
        showToast({
          tone: 'neutral',
          title: appCopy.workspace.pane.browser.browserTab.screenshotSavedPathCopied,
          description: appCopy.workspace.pane.browser.browserTab.noAgentIsFocused,
        })
      }
    },
    [tab.id, workspaceId, folderPath, saveCapture, paneHost],
  )

  const hasPage = Boolean(state ? state.url && state.url !== 'about:blank' : initialSrcRef.current !== 'about:blank')
  // Inspect and Screenshot act on the document the person can see; over the
  // error page the guest holds a chrome-error document nobody is looking at.
  const canCapture = hasPage && !state?.error
  // Before the first state arrives, a restored tab is loading its remembered
  // page: no empty state over it.
  const showEmpty = state
    ? !state.error && (!state.url || state.url === 'about:blank')
    : initialSrcRef.current === 'about:blank'
  const framed = viewport.mode !== 'fill'
  // The comment box under words selected on the page, while they are in
  // view on a page the person can see, the page has the keyboard, and the
  // picker is not up.
  const selectionAnchor =
    pageSelection &&
    pageSelection.text.length <= QUOTE_MAX_CHARS &&
    !pageBlurred &&
    active &&
    !picking &&
    !state?.error &&
    pageSelection.rect.bottom >= 0 &&
    pageSelection.rect.top <= pageSelection.viewport.height
      ? onScreen(pageSelection.rect, pageSelection.viewport)
      : null
  const quoting =
    writingOn ?? (pageSelection && selectionAnchor ? { selection: pageSelection, anchor: selectionAnchor } : null)
  // An agent that drives the page presses keys for the page, never for the person's comment.
  const takesKeys = quoting !== null && state?.controller !== 'agent'
  useEffect(() => {
    if (!takesKeys) return undefined
    sendToGuest(BROWSER_TAKE_QUOTE_KEYS_CHANNEL, true)
    return () => void sendToGuest(BROWSER_TAKE_QUOTE_KEYS_CHANNEL, false)
  }, [takesKeys])
  // The tab went behind another: what was written goes into the chat's draft.
  useEffect(() => {
    if (!active) quoteBoxRef.current?.leave()
  }, [active])
  // The guest's element is sized in this window's CSS px, which the window's
  // zoom stretches, so the device's size is divided by it: the page is laid out at the size asked for at any zoom.
  const deviceSize = framed ? guestLayoutSize(viewport, windowZoom) : null
  const scale = deviceSize ? fitViewportScale(deviceSize, canvasSize) : 1
  // The guest sits in ONE frame element in both modes; only the frame's
  // geometry changes. Moving a <webview> to another parent detaches and
  // re-attaches the guest, which reloads it from its initial `src` and gives
  // it a new WebContents main no longer knows.
  const frameStyle: React.CSSProperties = deviceSize
    ? {
        width: Math.round(deviceSize.width * scale),
        height: Math.round(deviceSize.height * scale),
        left: CANVAS_INSET_PX + Math.max(0, (canvasSize.width - deviceSize.width * scale) / 2),
        top: CANVAS_INSET_PX + Math.max(0, (canvasSize.height - deviceSize.height * scale) / 2),
      }
    : { inset: 0 }
  const guestStyle: React.CSSProperties = deviceSize
    ? {
        position: 'absolute',
        top: 0,
        left: 0,
        width: deviceSize.width,
        height: deviceSize.height,
        transform: `scale(${scale})`,
        // not-copy: a CSS transform origin, which no person reads.
        transformOrigin: 'top left',
        display: 'flex',
      }
    : { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'flex' }

  return (
    <div
      className="flex h-full w-full flex-col bg-[color:var(--bg-surface)]"
      onKeyDown={(event) => {
        // From the tab's own controls, the keys that the page answers when it
        // has focus: Primary+R reloads this page (with Shift, past the cache)
        // rather than the whole window, and Primary+L goes to the address.
        const key = event.key.toLowerCase()
        if (isPrimary(event) && !event.altKey && key === 'r') {
          event.preventDefault()
          void window.api.browserReload(tab.id, event.shiftKey)
          return
        }
        if (isPrimary(event) && !event.altKey && !event.shiftKey && key === 'l') {
          event.preventDefault()
          toolbarRef.current?.focusAddress()
          return
        }
        const zoom = zoomDirectionFor(event.key, isPrimary(event))
        if (zoom === null) return
        event.preventDefault()
        void window.api.browserZoomStep(tab.id, zoom)
      }}
    >
      <BrowserToolbar
        ref={toolbarRef}
        state={state}
        onNavigate={navigate}
        onBack={() => void window.api.browserBack(tab.id)}
        onForward={() => void window.api.browserForward(tab.id)}
        onReload={() => void window.api.browserReload(tab.id)}
        onStop={() => void window.api.browserStop(tab.id)}
        onAfterSubmit={() => webviewRef.current?.focus()}
        onOpenExternal={() => {
          void window.api.browserOpenExternal(tab.id).then((result) => {
            if (!result.ok) showToast({ tone: 'warn', title: result.message })
          })
        }}
        trailing={
          <>
            {state?.controller === 'agent' ? (
              // The agent violet, as on the tab and round the surface (ui/AgentPresence.tsx).
              <span className="inline-flex shrink-0 whitespace-nowrap">
                <span className="sr-only">{appCopy.workspace.pane.browser.browserTab.anAgentIsDrivingThis}</span>
                <AgentPill />
              </span>
            ) : null}
            {state?.recording ? (
              <BrowserRecordingIndicator
                recording={state.recording}
                onStop={() => void window.api.browserStopRecording(tab.id)}
              />
            ) : null}
            <Tooltip
              content={
                picking
                  ? appCopy.workspace.pane.browser.browserTab.stopInspecting
                  : canCapture
                    ? appCopy.workspace.pane.browser.browserTab.inspectElement
                    : appCopy.workspace.pane.browser.browserTab.openAPageFirst
              }
              placement="bottom"
            >
              <IconButton
                onClick={() => (picking ? stopPicking() : startPicking())}
                onContextMenu={(event) => {
                  event.preventDefault()
                  if (canCapture) setPickMenu({ x: event.clientX, y: event.clientY })
                }}
                aria-label={
                  picking
                    ? appCopy.workspace.pane.browser.browserTab.stopInspecting
                    : appCopy.workspace.pane.browser.browserTab.inspectElement
                }
                pressed={picking}
                disabled={!canCapture}
              >
                <InspectGlyph />
              </IconButton>
            </Tooltip>
            {pickMenu ? (
              <ContextMenu
                x={pickMenu.x}
                y={pickMenu.y}
                ariaLabel={appCopy.workspace.pane.browser.browserTab.elementPicker}
                onClose={() => setPickMenu(null)}
              >
                <MenuItem
                  onClick={() => {
                    setPickMenu(null)
                    startPicking('copy')
                  }}
                >
                  {appCopy.workspace.pane.browser.browserTab.pickAnElementToCopy}
                </MenuItem>
              </ContextMenu>
            ) : null}
            {/* One menu whatever the page state, so a focused trigger is never
                unmounted under the person. With no page there is nothing to
                take a picture of, and the button says so. */}
            <OverflowMenu
              ariaLabel={appCopy.workspace.pane.browser.browserTab.screenshot}
              renderTriggerControl={(props, opened) => (
                <Tooltip
                  content={
                    canCapture
                      ? appCopy.workspace.pane.browser.browserTab.screenshot
                      : appCopy.workspace.pane.browser.browserTab.openAPageFirst
                  }
                  placement="bottom"
                >
                  <IconButton {...props} pressed={opened} disabled={!canCapture}>
                    <CameraGlyph />
                  </IconButton>
                </Tooltip>
              )}
              items={[
                {
                  id: 'copy',
                  label: appCopy.workspace.pane.browser.browserTab.copyScreenshot,
                  onSelect: () => void capturePage('copy'),
                  disabled: !canCapture,
                },
                {
                  id: 'save',
                  label: appCopy.workspace.pane.browser.browserTab.saveToWorkspace,
                  onSelect: () => void capturePage('save'),
                  disabled: !canCapture || !folderPath,
                },
                {
                  id: 'send',
                  label: appCopy.workspace.pane.browser.browserTab.sendToAgent,
                  onSelect: () => void capturePage('send'),
                  disabled: !canCapture || !folderPath,
                },
              ]}
            />
            <BrowserViewMenu
              state={state}
              deviceToolbarOn={framed}
              onHardReload={() => void window.api.browserReload(tab.id, true)}
              onOpenDevTools={() => void window.api.browserOpenDevTools(tab.id)}
              onOpenWindow={() => void window.api.browserOpenWindow(tab.id)}
              onToggleDeviceToolbar={() =>
                setViewport(viewport.mode === 'fill' ? presetViewport(DEFAULT_BROWSER_DEVICE_PRESET_ID) : FILL)
              }
              onColorScheme={(scheme) => void window.api.browserSetColorScheme(tab.id, scheme)}
              onZoom={(direction) => void window.api.browserZoomStep(tab.id, direction)}
              onClearCookies={() => {
                void window.api.browserClearCookies().then((result) => {
                  if (!result.ok) {
                    showToast({
                      tone: 'error',
                      title: appCopy.workspace.pane.browser.browserTab.cookiesWereNotCleared,
                      description: result.message,
                    })
                    return
                  }
                  showToast({ tone: 'good', title: appCopy.workspace.pane.browser.browserTab.cookiesCleared })
                  void window.api.browserReload(tab.id)
                })
              }}
              onClearCache={() => {
                void window.api.browserClearCache().then((result) => {
                  if (!result.ok) {
                    showToast({
                      tone: 'error',
                      title: appCopy.workspace.pane.browser.browserTab.theCacheWasNotCleared,
                      description: result.message,
                    })
                    return
                  }
                  showToast({ tone: 'good', title: appCopy.workspace.pane.browser.browserTab.cacheCleared })
                  void window.api.browserReload(tab.id, true)
                })
              }}
            />
          </>
        }
      />
      {framed ? (
        <BrowserDeviceToolbar viewport={viewport} onChange={setViewport} onClose={() => setViewport(FILL)} />
      ) : null}
      <div ref={canvasRef} className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className={`absolute overflow-hidden ${
            framed ? 'border border-[color:var(--border-default)] bg-[color:var(--bg-surface)]' : ''
          }`}
          style={frameStyle}
        >
          {config ? (
            <webview
              ref={webviewRef as React.Ref<EmbeddedWebviewElement>}
              src={initialSrcRef.current}
              partition={config.partition}
              webpreferences={BROWSER_WEBPREFERENCES}
              {...(config.preloadUrl ? { preload: config.preloadUrl } : {})}
              {...WEBVIEW_ALLOW_POPUPS}
              // Hidden under the empty state or the error page while either
              // shows, but never `visibility:hidden`: macOS blanks a hidden
              // guest for good.
              style={guestStyle}
              aria-label={appCopy.workspace.pane.browser.browserTab.webPageFor(
                tab.title ?? appCopy.workspace.pane.browser.browserTab.thisTab,
              )}
              tabIndex={active ? 0 : -1}
            />
          ) : null}
          {/* The agent's hand, drawn over the guest in the frame's own space so
              it scales with the device frame. A later sibling composites above
              the <webview>; no stacking tier is needed. */}
          <AgentBrowserCursor tabId={tab.id} scale={scale} controller={state?.controller ?? 'none'} />
        </div>
        {framed ? (
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-2 font-mono text-micro tabular-nums text-[color:var(--text-subtle)]"
          >
            {viewport.width} × {viewport.height}
          </span>
        ) : null}
        {showEmpty ? (
          <div className="absolute inset-0">
            <BrowserStartPage workspaceId={workspaceId} active={active} recentUrls={recentUrls} onOpen={navigate} />
          </div>
        ) : null}
        {state?.error ? (
          <div className="absolute inset-0">
            <BrowserErrorPage error={state.error} onReload={() => void window.api.browserReload(tab.id)} />
          </div>
        ) : null}
        {quoting ? (
          <QuoteBox
            ref={quoteBoxRef}
            anchor={quoting.anchor}
            onEngaged={() => setWritingOn(quoting)}
            onClose={closeQuoteBox}
            onQuote={(comment, send) => quotePageSelection(quoting.selection, quoting.anchor, { comment, send })}
          />
        ) : null}
      </div>
    </div>
  )
}

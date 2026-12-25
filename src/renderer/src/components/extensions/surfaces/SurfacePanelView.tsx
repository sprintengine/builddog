import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react'

import { copy } from '../../../../../shared/copy'
import { OutlineButton } from '../../ui/Buttons'
import { InlineNotice } from '../../ui/InlineNotice'
import { Spinner } from '../../ui/Spinner'
import { useLaunchableCliOptions } from '../../workspace/agentComposer/useAgentComposer'
import { ComponentsView } from '../components/ComponentsView'
import type { SurfacePanelSession } from './surfacePanelSession'

// A surface panel as a window draws it: the reader's tree in BuildDog's own
// controls (ComponentsView), the sentence of an action that the panel
// refused above it, and, while the panel cannot be drawn, the one sentence
// that says why, with one action that subscribes afresh. Desktop windows and
// browser tabs draw it the same way.

// A panel quicker than this shows no spinner at all.
const LOADING_GRACE_MS = 300

/** The narrowest panel that holds its content and a drawer beside it, in px. */
const BESIDE_MIN_WIDTH = 840

/** Whether an element is at least so wide, kept as it changes. */
function useAtLeast(element: HTMLElement | null, width: number): boolean {
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    if (!element) return undefined
    const read = () => setWide(element.clientWidth >= width)
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, width])
  return wide
}

/** What a surface says in the place of its content, when there is none to draw. */
export function SurfaceMessage({ children }: { children: ReactNode }): ReactElement {
  return <p className="max-w-[40ch] text-center text-body text-[color:var(--text-muted)]">{children}</p>
}

export function SurfacePanelView({
  session,
  openLink,
  locale,
}: {
  session: SurfacePanelSession
  /** A Link's own address, opened by the window after a press that stood still. */
  openLink(href: string): void
  locale: string
}): ReactElement {
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  const [waited, setWaited] = useState(false)
  const { chats: agentRuntimes } = useLaunchableCliOptions()
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null)
  const [besideRoot, setBesideRoot] = useState<HTMLElement | null>(null)
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const roomBeside = useAtLeast(frame, BESIDE_MIN_WIDTH)
  // The window's gesture grant goes with the press that it was granted to, and only that one.
  const granted = useRef(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS)
    return () => clearTimeout(timer)
  }, [])

  const tree = state.view?.ok ? state.view.tree : null
  const retry = (
    <OutlineButton size="sm" onClick={() => session.retry()}>
      {copy.extensions.surfacePanel.tryAgain}
    </OutlineButton>
  )
  if (!tree) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-[var(--sem-space-md)] p-[var(--sem-space-lg)]"
        aria-busy={!state.unavailable}
      >
        {state.unavailable ? (
          <>
            <SurfaceMessage>{state.unavailable}</SurfaceMessage>
            {retry}
          </>
        ) : waited ? (
          <Spinner label={copy.extensions.surfacePanel.loading} />
        ) : null}
      </div>
    )
  }
  const notice = state.unavailable ?? state.refused
  // A refusal answers one action, and the panel goes on: only a panel that stopped is tried again.
  const action = state.unavailable ? retry : undefined
  return (
    <div
      ref={setFrame}
      className="relative isolate flex h-full min-h-0 flex-col overflow-hidden"
      data-surface-panel=""
      data-overlay-scope=""
    >
      {notice ? <InlineNotice tone="warn" title={notice} action={action} className="m-[var(--sem-space-sm)]" /> : null}
      <div className="flex min-h-0 flex-1" data-overlay-covered="">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto p-[var(--sem-space-lg)]" data-components-scroll="">
          {overlayRoot ? (
            <ComponentsView
              tree={tree}
              revision={state.revision}
              pendingEdits={state.pendingEdits}
              dispatch={(callback, args, extra) => {
                const gesture = granted.current
                granted.current = false
                session.dispatch(callback, args, { ...extra, gesture })
              }}
              grantGesture={(stood) => {
                granted.current = stood
              }}
              openLink={openLink}
              readImage={async () => null}
              {...(session.savesSecrets() ? { saveSecret: session.saveSecret } : {})}
              inert={state.unavailable !== null}
              locale={locale}
              run={state.run}
              agentRuntimes={agentRuntimes}
              overlayRoot={overlayRoot}
              besideRoot={roomBeside ? besideRoot : null}
            />
          ) : null}
        </div>
        <div ref={setBesideRoot} data-components-beside="" className="contents" />
      </div>
      <div ref={setOverlayRoot} data-components-overlay="" className="contents" />
    </div>
  )
}

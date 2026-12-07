import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react'

import { copy } from '../../../../../shared/copy'
import { Badge } from '../../ui/Badge'
import { EmptyState } from '../../ui/EmptyState'
import { GhostButton } from '../../ui/Buttons'
import { InlineNotice } from '../../ui/InlineNotice'
import { Spinner } from '../../ui/Spinner'
import { useLaunchableCliOptions } from '../../workspace/agentComposer/useAgentComposer'
import { ComponentsView } from './ComponentsView'
import type { ComponentsPanelSession } from './componentsPanelSession'

// A components panel as the window draws it: the tree its hidden run
// rendered, in Studio's own controls (ComponentsView), and around it what
// Studio says about the run: what the panel threw (a banner naming the
// extension), a view it refused to draw, a save that did not load (inline, at
// its file, line and column, over the last tree, which then answers nothing),
// and a brief Reloaded mark after a development folder's save.

const RELOADED_MS = 1600
// A panel quicker than this shows no spinner at all.
const LOADING_GRACE_MS = 300

export function ComponentsPanelHost({
  session,
  extensionName,
  openLink,
  readImage,
  locale,
}: {
  session: ComponentsPanelSession
  extensionName: string
  openLink(href: string): void
  readImage(src: string): Promise<string | null>
  locale: string
}): ReactElement {
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  const [reloadedShown, setReloadedShown] = useState(false)
  const [waited, setWaited] = useState(false)
  // The chat runtimes an AgentPicker lists: the ones the composer offers a chat,
  // on the BuildDog this window and the panel's extension both run on.
  const { chats: agentRuntimes } = useLaunchableCliOptions()
  // The layer a panel's Dialog or Drawer is drawn in: over the panel's frame and
  // outside its scroll, so an overlay covers what the person sees of the panel.
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null)

  useEffect(() => {
    if (state.reloadedAt === null) return
    setReloadedShown(true)
    const timer = setTimeout(() => setReloadedShown(false), RELOADED_MS)
    return () => clearTimeout(timer)
  }, [state.reloadedAt])

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS)
    return () => clearTimeout(timer)
  }, [])

  if (!state.tree && state.loadError) {
    return <EmptyState title={copy.extensions.components.componentsPanelHost.couldNotLoad} body={state.loadError} />
  }
  // Waiting for the first tree, unless the panel already threw or drew what Studio refused.
  if (!state.tree && !state.drawn && state.errors.length === 0 && !state.refused) {
    return (
      <div className="flex h-full items-center justify-center" aria-busy="true">
        {waited ? <Spinner label={copy.extensions.components.componentsPanelHost.loadingThePanel} /> : null}
      </div>
    )
  }

  const inert = state.loadError !== null || !state.drawn
  const loadErrorLines = state.loadError ? state.loadError.split('\n').filter((line) => line.trim()) : null
  return (
    // The element that holds the overlay layer clips it and starts a stacking
    // context, so a panel's Dialog or Drawer stays inside the panel and can never
    // draw over the window around it, whatever z-index it is given.
    <div
      className="relative isolate flex h-full min-h-0 flex-col overflow-hidden"
      data-components-panel=""
      data-overlay-scope=""
    >
      {state.errors.length > 0 ? (
        // A card where the panel failed, like the load error below it: never a
        // strip across the panel (AGENTS.md, "Warnings").
        <InlineNotice
          tone="error"
          title={copy.extensions.components.componentsPanelHost.hitAnError(extensionName)}
          detail={state.errors[state.errors.length - 1]}
          action={
            <GhostButton size="sm" onClick={() => session.dismissError()}>
              {copy.extensions.components.componentsPanelHost.dismiss}
            </GhostButton>
          }
          className="m-[var(--sem-space-sm)]"
        />
      ) : null}
      {loadErrorLines ? (
        // The first line names the file, line and column, so it is shown; the rest (a stack) waits behind details.
        <InlineNotice
          tone="error"
          title={
            session.development
              ? copy.extensions.components.componentsPanelHost.saveDidNotLoad
              : copy.extensions.components.componentsPanelHost.panelStopped
          }
          hint={loadErrorLines[0]}
          {...(loadErrorLines.length > 1 ? { detail: state.loadError ?? '' } : {})}
          className="m-[var(--sem-space-sm)]"
        />
      ) : null}
      {state.refused ? <InlineNotice tone="warn" title={state.refused} className="m-[var(--sem-space-sm)]" /> : null}
      <div
        className="min-h-0 flex-1 overflow-auto p-[var(--sem-space-lg)]"
        data-components-scroll=""
        // The panel's content under its overlays: inert while one is open (containedOverlay.ts).
        data-overlay-covered=""
      >
        {/* Drawn once the overlay layer is known, in the same commit, so a first
            tree that already holds an open Dialog or Drawer is drawn in the layer
            from the start. With no layer it would be drawn over the whole window
            and decide to take focus from wherever focus is. */}
        {overlayRoot ? (
          <ComponentsView
            tree={state.tree}
            revision={state.revision}
            dispatch={session.dispatch}
            grantGesture={session.grantGesture}
            openLink={openLink}
            readImage={readImage}
            inert={inert}
            locale={locale}
            run={state.run}
            agentRuntimes={agentRuntimes}
            overlayRoot={overlayRoot}
          />
        ) : null}
      </div>
      <div ref={setOverlayRoot} data-components-overlay="" className="contents" />
      {reloadedShown ? (
        <div className="pointer-events-none absolute right-[var(--sem-space-sm)] top-[var(--sem-space-sm)]">
          <Badge tone="accent">{copy.extensions.components.componentsPanelHost.reloaded}</Badge>
        </div>
      ) : null}
    </div>
  )
}

import React, { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { StudioAgentSurfaceState } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { ComponentsView } from '../../../extensions/components/ComponentsView'
import { createSurfaceSession, type SurfacePanelSession } from '../../../extensions/surfaces/surfacePanelSession'
import { OutlineButton } from '../../../ui/Buttons'
import { InlineNotice } from '../../../ui/InlineNotice'
import { Spinner } from '../../../ui/Spinner'
import { useLaunchableCliOptions } from '../../../workspace/agentComposer/useAgentComposer'
import { openFileSurface } from '../../../../utils/openFileSurface'
import { useConversationLinkContext } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport, type ConversationTransport } from '../conversationTransport'
import { chatFileToOpen, useShellReach } from '../shellReach'
import { agentSurfaceIdOf, agentSurfaceLine } from './agentSurfaceModel'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'

// A surface that the chat's agent drew in its chat (Studio's `surface.show`
// or `surface.ask`), drawn where the call is, with the same controls that an
// extension's surface panel draws (ComponentsView), through the same session
// (surfacePanelSession.ts) over the chat's own transport. The surface is kept
// on the Studio that the chat lives on, so every window, a paired machine and
// a browser tab draw the same one, and a press goes to that Studio, which
// hands it to the agent.
//
// The surface takes presses while it is open and this connection's grant may
// send in the chat. Answered or closed, it stays drawn and still, with one
// line under it that says what was chosen or that the agent closed it.

const t = copy.panels.agentChat.agentSurface
// A surface quicker than this shows no spinner at all.
const LOADING_GRACE_MS = 300

export const AgentSurfaceCard = memo(function AgentSurfaceCard({
  tool,
  fallback,
}: {
  tool: TranscriptToolEntry
  /** Drawn instead where there is no surface to follow: a call that names none, or a chat with no way to follow one. */
  fallback: React.ReactNode
}): React.ReactNode {
  const surfaceId = agentSurfaceIdOf(tool)
  const link = useConversationLinkContext()
  const transport = useConversationTransport()
  if (!surfaceId || !link?.agentId || !transport.followAgentSurface) return fallback
  const key: ConversationKey = {
    workspaceId: link.workspaceId,
    agentId: link.agentId,
    workspaceRoot: link.workspaceRoot,
  }
  return (
    <AgentSurfaceFrame
      chatKey={key}
      surfaceId={surfaceId}
      transport={transport}
      running={tool.status !== 'done'}
      cwd={link.cwd}
      fallback={fallback}
    />
  )
})

function AgentSurfaceFrame({
  chatKey,
  surfaceId,
  transport,
  running,
  cwd,
  fallback,
}: {
  chatKey: ConversationKey
  surfaceId: string
  transport: ConversationTransport
  /** The call still runs: until the Studio has the surface, the card waits rather than saying it is gone. */
  running: boolean
  cwd: string | undefined
  fallback: React.ReactNode
}): React.ReactNode {
  const [session, setSession] = useState<SurfacePanelSession | null>(null)
  const [surfaceState, setSurfaceState] = useState<StudioAgentSurfaceState | null>(null)
  const [canPress, setCanPress] = useState(false)
  const [stopped, setStopped] = useState<string | null>(null)
  const reach = useShellReach()
  const route = transport.environment.route
  const where = useRef({ reach, route, cwd })
  where.current = { reach, route, cwd }
  const { workspaceId, agentId, workspaceRoot } = chatKey

  useEffect(() => {
    let ended = false
    setStopped(null)
    const made = createSurfaceSession({
      channel: {
        subscribe: (_args, on) =>
          transport.followAgentSurface!(
            { key: { workspaceId, agentId, workspaceRoot }, surfaceId },
            {
              onAccess: (allowed) => {
                if (!ended) setCanPress(allowed)
              },
              onPayload: (payload) => {
                if (ended) return
                if (payload.type === 'state') {
                  const { type: _type, ...state } = payload
                  setSurfaceState(state)
                } else on.onPayload(payload)
              },
              onEnd: (message) => {
                if (ended) return
                if (message === t.needsNewerStudio) setStopped(message)
                on.onEnd(message)
              },
            },
          ),
        act: (viewer, up, commandId) => transport.actOnAgentSurface!({ viewer, up, commandId }),
      },
      words: t,
      openUrl: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
      // A surface in a chat opens no other chat, and says so.
      openChat: () => false,
      openFile: (file) => {
        const { reach, route, cwd } = where.current
        const path = chatFileToOpen(file.path, reach, route)
        if (!path) return
        openFileSurface({
          workspaceId,
          path,
          name: path.split(/[\\/]/).pop() ?? path,
          ...(file.line === undefined ? {} : { lineNumber: file.line }),
          ...(file.column === undefined ? {} : { column: file.column }),
          ...(cwd ? { rootPath: chatFileToOpen(cwd, reach, route) ?? undefined } : {}),
        })
      },
      locale: navigator.language,
      warn: (message) => console.warn(`[agent surface] ${surfaceId}: ${message}`),
    })
    setSession(made)
    return () => {
      ended = true
      made.close()
    }
  }, [transport, workspaceId, agentId, workspaceRoot, surfaceId])

  // A Studio from before surfaces in a chat: the call stays its tool row.
  if (stopped) return fallback
  if (!session) return null
  return (
    <AgentSurfaceBody
      session={session}
      surfaceState={surfaceState}
      canPress={canPress && transport.capabilities.operate && transport.actOnAgentSurface !== undefined}
      running={running}
    />
  )
}

function AgentSurfaceBody({
  session,
  surfaceState,
  canPress,
  running,
}: {
  session: SurfacePanelSession
  surfaceState: StudioAgentSurfaceState | null
  canPress: boolean
  running: boolean
}): React.ReactNode {
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  const [waited, setWaited] = useState(false)
  const { chats: agentRuntimes } = useLaunchableCliOptions()
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null)
  // The window's gesture grant goes with the press that it was granted to, and only that one.
  const granted = useRef(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS)
    return () => clearTimeout(timer)
  }, [])

  const tree = state.view?.ok ? state.view.tree : null
  if (!tree) {
    // While the call runs, the Studio may not have the surface yet: it is drawn as soon as it does.
    if (state.unavailable && !running)
      return (
        <InlineNotice
          tone="warn"
          title={state.unavailable}
          action={
            <OutlineButton size="sm" onClick={() => session.retry()}>
              {t.tryAgain}
            </OutlineButton>
          }
          className="mb-3"
        />
      )
    return (
      <div className="mb-3 flex min-h-8 items-center" aria-busy="true">
        {waited ? <Spinner label={t.loading} /> : null}
      </div>
    )
  }
  const open = surfaceState?.state === 'open'
  const line = agentSurfaceLine(surfaceState)
  const notice = state.unavailable ?? state.refused
  return (
    <div data-copy-exclude="" className="mb-3 w-full">
      <div
        className={
          'relative isolate w-full overflow-hidden rounded-lg border border-[color:var(--border-default)] ' +
          'bg-[color:var(--bg-surface-raised)]'
        }
        data-agent-surface=""
        data-overlay-scope=""
      >
        {notice ? <InlineNotice tone="warn" title={notice} className="m-[var(--sem-space-sm)]" /> : null}
        <div className="p-[var(--sem-space-md)]" data-overlay-covered="">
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
              openLink={(href) => void window.open(href, '_blank', 'noopener,noreferrer')}
              readImage={async () => null}
              inert={!open || !canPress || state.unavailable !== null}
              locale={navigator.language}
              run={state.run}
              agentRuntimes={agentRuntimes}
              overlayRoot={overlayRoot}
            />
          ) : null}
        </div>
        <div ref={setOverlayRoot} data-components-overlay="" className="contents" />
      </div>
      {line ? <p className="mt-1.5 text-meta text-[color:var(--text-muted)]">{line}</p> : null}
    </div>
  )
}

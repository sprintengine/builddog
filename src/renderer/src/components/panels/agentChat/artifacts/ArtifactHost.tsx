import { lazy, Suspense, useEffect } from 'react'

import { selectActiveWorkspaceId } from '../../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { subscribePaneReveal } from '../../../workspace/pane/paneReveal'
import { mountedChatViewFor } from '../mountedChatViews'
import { readSubagentViews } from '../subagentViewStack'
import { closeArtifact, useOpenedArtifact, type ArtifactOwner } from './openArtifact'

const ArtifactDialog = lazy(() => import('./ArtifactDialog'))

/** The window's one place for an open artifact, whichever chat it was opened from. */
export function ArtifactHost() {
  const opened = useOpenedArtifact()
  const owner = opened?.owner
  useEffect(() => {
    if (!owner) return
    const stop = closeAsTheWindowGoesElsewhere(owner)
    return () => {
      stop()
      focusChatAgain(owner)
    }
  }, [owner])
  if (!opened) return null
  const { agentId, artifactId } = opened
  return (
    <Suspense fallback={null}>
      <ArtifactDialog
        key={JSON.stringify([
          opened.owner.chat.environment?.route,
          opened.owner.chat.chatId,
          opened.owner.rootAgentId,
          agentId,
          artifactId,
        ])}
        opened={opened}
      />
    </Suspense>
  )
}

/**
 * The dialog covers the window, so what the chat beside it opens (a file, a
 * browser tab, another chat) would open where nobody sees it.
 */
function closeAsTheWindowGoesElsewhere(owner: ArtifactOwner): () => void {
  const place = (state = useWorkspaceStore.getState()) =>
    `${selectActiveWorkspaceId(state) ?? ''}\n${state.activeGlobalSurface ?? ''}`
  const here = place()
  const stops = [
    useWorkspaceStore.subscribe((state) => {
      if (place(state) !== here) closeArtifact()
    }),
    subscribePaneReveal((workspaceId) => {
      if (workspaceId === owner.workspaceId) closeArtifact()
    }),
  ]
  return () => stops.forEach((stop) => stop())
}

/** How soon after an artifact closes its chat has to be back to take the keyboard. */
const BACK_MS = 1_000

/**
 * The card that opened the artifact went while the chat was beside it, so the
 * keyboard has nowhere to go back to. It goes to the chat's message box, once
 * the chat is back in its place and its box is drawn, unless something else
 * has taken the keyboard by then.
 */
function focusChatAgain({ workspaceId, rootAgentId }: ArtifactOwner): void {
  const until = Date.now() + BACK_MS
  const shown = readSubagentViews(workspaceId, rootAgentId).findLast((view) => view.kind === 'chat')
  const tryIt = () => {
    if (document.activeElement !== document.body || Date.now() > until) return
    mountedChatViewFor(workspaceId, shown?.agentId ?? rootAgentId)?.focusComposer?.()
    requestAnimationFrame(tryIt)
  }
  requestAnimationFrame(tryIt)
}

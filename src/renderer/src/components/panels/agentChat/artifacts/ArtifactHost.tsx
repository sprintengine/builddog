import { lazy, Suspense } from 'react'

import { useOpenedArtifact } from './openArtifact'

const ArtifactDialog = lazy(() => import('./ArtifactDialog'))

/** The window's one place for an open artifact, whichever chat it was opened from. */
export function ArtifactHost() {
  const opened = useOpenedArtifact()
  if (!opened) return null
  const { owner, agentId, artifactId } = opened
  return (
    <Suspense fallback={null}>
      <ArtifactDialog
        key={JSON.stringify([owner.chat.environment?.route, owner.chat.chatId, agentId, artifactId])}
        opened={opened}
      />
    </Suspense>
  )
}

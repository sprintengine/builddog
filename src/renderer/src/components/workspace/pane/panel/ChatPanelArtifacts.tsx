import { useState } from 'react'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { ArtifactGlyph } from '../../../panels/agentChat/artifacts/ArtifactGlyph'
import { useChatArtifacts } from '../../../panels/agentChat/artifacts/chatArtifacts'
import { openArtifact, useArtifactChatView } from '../../../panels/agentChat/artifacts/openArtifact'
import { usePaneChat } from '../../../panels/agentChat/paneChat'
import { GhostButton, TruncatedText } from '../../../ui'
import { PanelGroup, PanelRow } from './PanelRow'

// What the agent in view made and named, the newest change first. It is read
// as the chat's own cards read it, through the chat that is drawn, so it is
// the same for a chat on any machine. A long list starts folded: the card is
// for a glance, and the rest of what it says stands under this.

const words = copy.panels.agentChat.artifacts

/** How many are listed before the rest are asked for. */
const FOLDED = 5

export function ChatPanelArtifacts({
  workspaceId,
  rootAgentId,
  agentId,
}: {
  workspaceId: string
  /** The chat's own agent, over a sub-agent in view. */
  rootAgentId: string
  agentId: string
}) {
  const view = useArtifactChatView(workspaceId, agentId)
  const chat = usePaneChat(workspaceId)
  const artifacts = useChatArtifacts(view?.transport ?? null, view?.key ?? null)
  const [all, setAll] = useState(false)
  if (!artifacts?.length) return null
  const open = (artifact: StudioArtifact) =>
    openArtifact({
      owner: { workspaceId, rootAgentId, chat },
      agentId,
      artifactId: artifact.id,
      version: null,
      turnId: null,
    })
  // One more than the fold is shown rather than a button that uncovers one row.
  const folded = !all && artifacts.length > FOLDED + 1
  return (
    <section aria-label={words.artifacts} data-panel-artifacts="">
      <PanelGroup>
        {(folded ? artifacts.slice(0, FOLDED) : artifacts).map((artifact) => {
          const version = artifact.versions[0]!.version
          return (
            <PanelRow
              key={artifact.id}
              glyph={<ArtifactGlyph format={artifact.format} className="icon-sm" />}
              label={<TruncatedText as="span" text={artifact.title} />}
              meta={words.version(version)}
              onClick={() => open(artifact)}
              ariaLabel={words.open(artifact.title, version)}
            />
          )
        })}
      </PanelGroup>
      {folded ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={() => setAll(true)} className="mt-1">
          {words.showAll(artifacts.length)}
        </GhostButton>
      ) : null}
    </section>
  )
}

import React, { memo, useContext } from 'react'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'
import { visualKey } from '../../../../../../shared/chat-quotes'
import { copy } from '../../../../../../shared/copy'
import { MediaButton, TruncatedText } from '../../../ui'
import { EnlargeGlyph } from '../../../ui/CodeBlockGlyphs'
import { useConversationLinkContext } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport, type ConversationTransport } from '../conversationTransport'
import { savedArtifactOf } from '../turnFolds'
import { ArtifactBody, ArtifactFailed, ArtifactWait, PREVIEW_HEIGHT } from './ArtifactBody'
import { ArtifactGlyph } from './ArtifactGlyph'
import { artifactContentKey } from './artifactKey'
import { useArtifactContent, useChatArtifacts } from './chatArtifacts'
import { ArtifactOwnerContext, openArtifact } from './openArtifact'

// What the chat's agent made and named (Studio's `artifact.save`), where it
// saved it: its name, its version, and what it looks like. The whole card
// opens it. An older save keeps its line and drops its preview once there is a
// newer version, so a page worked on ten times is drawn once.

const words = copy.panels.agentChat.artifacts

export const ArtifactCard = memo(function ArtifactCard({
  tool,
  fallback,
}: {
  tool: TranscriptToolEntry
  /** Drawn instead where there is nothing to open: an answer that names none, or a view that is not a chat's. */
  fallback: React.ReactNode
}): React.ReactNode {
  const saved = savedArtifactOf(tool)
  const link = useConversationLinkContext()
  const owner = useContext(ArtifactOwnerContext)
  const transport = useConversationTransport()
  const key =
    link?.agentId && owner
      ? { workspaceId: link.workspaceId, agentId: link.agentId, workspaceRoot: link.workspaceRoot }
      : null
  const artifacts = useChatArtifacts(saved ? transport : null, key)
  if (!saved || !key || !owner || !transport.followArtifacts) return fallback
  const artifact = artifacts?.find((each) => each.id === saved.artifactId)
  // It has gone from its server, with its versions.
  if (artifacts && !artifact) return fallback
  const { version, title } = saved
  const newest = artifact?.versions[0]?.version === version
  const open = () =>
    openArtifact({ owner, agentId: key.agentId, artifactId: saved.artifactId, version, turnId: tool.turnId })
  return (
    <div
      className="relative mb-3 w-full overflow-hidden rounded-lg border border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)] hover:border-[color:var(--border-strong)]"
      data-artifact-card={saved.artifactId}
      data-copy-exclude=""
    >
      <div className="flex min-h-control-lg items-center gap-2 px-3 text-body">
        <ArtifactGlyph format={artifact?.format ?? null} className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
        <TruncatedText as="span" text={title} className="min-w-0 flex-1 font-medium text-[color:var(--text-strong)]" />
        <span className="shrink-0 text-meta text-[color:var(--text-muted)]">{words.version(version)}</span>
        <EnlargeGlyph className="size-icon-xs shrink-0 text-[color:var(--text-muted)]" />
      </div>
      {artifact && newest ? (
        <div
          className="overflow-hidden border-t border-[color:var(--border-subtle)] p-3"
          style={{ maxHeight: PREVIEW_HEIGHT + 24 }}
          // The button over it is the one way in: nothing in the preview is pressed or tabbed to.
          inert
        >
          <Preview artifact={artifact} version={version} transport={transport} chatKey={key} />
        </div>
      ) : null}
      <MediaButton
        aria-label={words.open(title, version)}
        data-visual-source={visualKey(artifactContentKey(saved.artifactId, version))}
        className="absolute inset-0 h-full w-full !rounded-lg !border-transparent bg-transparent"
        onClick={open}
      />
    </div>
  )
})

function Preview({
  artifact,
  version,
  transport,
  chatKey,
}: {
  artifact: StudioArtifact
  version: number
  transport: ConversationTransport
  chatKey: ConversationKey
}) {
  const { read } = useArtifactContent(transport, chatKey, artifact.id, version)
  if (!read) return <ArtifactWait />
  if (!read.ok) return <ArtifactFailed message={read.message} />
  return <ArtifactBody title={artifact.title} format={artifact.format} read={read.read} preview />
}

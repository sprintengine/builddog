import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { GhostButton, InlineNotice, OutlineButton, OverflowMenu, Tooltip, TruncatedText } from '../../../ui'
import { ChevronDownGlyph } from '../../../ui/CommonGlyphs'
import { FOCUS_RING_INSET_CLASS } from '../../../ui/tokens'
import { openChatOfAgent, useChatNotOpen } from '../../../workspace/pane/chatSide'
import { ConversationLinkProvider } from '../conversationLinks'
import { ConversationTransportProvider } from '../conversationTransport'
import { needThreads } from '../subagentViewStack'
import { useVisualComments, type PickOnVisual } from '../visualComments'
import { VisualCommentsProvider } from '../visualCommentStore'
import { ArtifactBody, ArtifactFailed, ArtifactWait } from './ArtifactBody'
import { artifactContentKey, artifactPictureSrc } from './artifactKey'
import { useArtifactContent, useChatArtifacts } from './chatArtifacts'
import {
  ArtifactOwnerContext,
  useArtifactChatView,
  useNoChatForArtifacts,
  type ArtifactChatView,
  type ArtifactOwner,
  type OpenedArtifact,
} from './openArtifact'

// An artifact, open beside the chat that it was made in. It is read through
// the chat of the agent that made it, which is drawn all the while: the chat
// itself, or a sub-agent, which its chat draws out of sight for this
// (`needThreads`). A comment goes into that agent's message box, and from there
// to it, so what is said about a thread's artifact goes to the thread and not
// to the project's own agent beside it. The thread's name stands over the
// artifact, and goes to the thread. Where the chat is not open there is nothing
// to read it through, so the tab says that and opens the chat.

const words = copy.panels.agentChat.artifacts

type ArtifactPaneProps = {
  owner: ArtifactOwner
  opened: OpenedArtifact
  /** Goes to the sub-agent that made it. */
  onOpenAgent: () => void
  /** Told the artifact's name, for what it is drawn in. */
  onNamed?: (title: string) => void
  /** What stands first in its row of controls. */
  leading?: ReactNode
}

export function ArtifactPane(props: ArtifactPaneProps) {
  const { owner, opened } = props
  const { workspaceId } = owner
  const { rootAgentId, agentId, artifactId } = opened
  const path = [...opened.under, agentId].join('\n')
  const ofSubagent = agentId !== rootAgentId
  useEffect(
    () => (ofSubagent ? needThreads(workspaceId, rootAgentId, path.split('\n')) : undefined),
    [ofSubagent, workspaceId, rootAgentId, path],
  )
  const view = useArtifactChatView(workspaceId, agentId)
  const noChat = useNoChatForArtifacts(workspaceId, agentId)
  const noRoot = useNoChatForArtifacts(workspaceId, rootAgentId)
  const why = noChat ?? noRoot
  const notOpen = useChatNotOpen(workspaceId, rootAgentId)
  return (
    // It takes the keyboard back from the frame of a page that a menu was opened over.
    <div
      tabIndex={-1}
      className={`flex h-full min-h-0 flex-col bg-[color:var(--bg-surface)] ${FOCUS_RING_INSET_CLASS}`}
      data-artifact-open={artifactId}
    >
      {view ? (
        <VisualCommentsProvider value={view.comments}>
          <Followed {...props} view={view} />
        </VisualCommentsProvider>
      ) : (
        <Without {...props} why={why}>
          {notOpen && !why ? <ChatNotOpen workspaceId={workspaceId} agentId={rootAgentId} /> : null}
        </Without>
      )}
    </div>
  )
}

/** Nothing to show yet, or ever. */
function Without({ leading, why, children }: { leading?: ReactNode; why: string | null; children?: ReactNode }) {
  return (
    <>
      {leading ? <div className="flex min-h-control-lg items-center px-2">{leading}</div> : null}
      {why ? <ArtifactFailed message={why} /> : (children ?? <ArtifactWait />)}
    </>
  )
}

function ChatNotOpen({ workspaceId, agentId }: { workspaceId: string; agentId: string }) {
  const open = () => {
    const { workspaces } = useWorkspaceStore.getState()
    const name = workspaces.find(({ id }) => id === workspaceId)?.agents[agentId]?.name
    openChatOfAgent(workspaceId, agentId, name || words.chat)
  }
  return (
    <InlineNotice
      tone="warn"
      title={words.chatNotOpen}
      action={
        <OutlineButton size="sm" onClick={open}>
          {words.openChat}
        </OutlineButton>
      }
      className="m-3"
    />
  )
}

type InChat = ArtifactPaneProps & { view: ArtifactChatView }

function Followed(props: InChat) {
  const { view, opened, leading, onNamed } = props
  const artifacts = useChatArtifacts(view.transport, view.key)
  const artifact = artifacts?.find((each) => each.id === opened.artifactId)
  const title = artifact?.title
  useEffect(() => {
    if (title) onNamed?.(title)
  }, [title, onNamed])
  return artifact ? (
    <Shown {...props} artifact={artifact} />
  ) : (
    <Without leading={leading} why={artifacts ? words.gone : null} />
  )
}

function Shown({ artifact, opened, owner, view, onOpenAgent, leading }: InChat & { artifact: StudioArtifact }) {
  const { versions, title, format } = artifact
  const { asked } = opened
  const newest = versions[0]!
  // The version picked; none follows the newest, so the next one shows as the agent saves it.
  const start = () => ({
    asked: asked?.key,
    picked: asked?.version === newest.version ? null : (asked?.version ?? null),
  })
  const [at, setAt] = useState(start)
  // Opened again from somewhere, it shows what was asked for there.
  if (at.asked !== asked?.key) setAt(start())
  const { version } = versions.find((each) => each.version === at.picked) ?? newest
  const { read, again } = useArtifactContent(view.transport, view.key, artifact.id, version)
  const pickRef = useRef<PickOnVisual | null>(null)
  const pick = useCallback<PickOnVisual>(async (share, screen) => (await pickRef.current?.(share, screen)) ?? null, [])
  // The chat is beside it, so the artifact stays open when its comments go.
  const stay = useCallback(() => undefined, [])
  const turnId = asked?.version === version ? asked.turnId : null
  const drawn = format === 'picture' || format === 'diagram'
  const visual = useMemo(
    () => ({
      content: artifactContentKey(artifact.id, version),
      name: words.named(title, version),
      kind: format === 'picture' ? ('picture' as const) : ('drawing' as const),
      turnId,
      picture: format === 'picture' && read?.ok ? artifactPictureSrc(read.read) : null,
    }),
    [artifact.id, version, title, format, turnId, read],
  )
  const comments = useVisualComments(visual, stay, pick, drawn)
  const says = view.comments ? words.commentsGoTo(view.name) : words.madeIn(view.name)
  return (
    <>
      <div className="flex min-h-control-lg shrink-0 items-center gap-1 px-2">
        {leading}
        {opened.agentId !== opened.rootAgentId ? (
          <Tooltip content={says} wrapperClassName="flex min-w-0">
            <GhostButton size="sm" onClick={onOpenAgent} aria-label={says} data-artifact-agent="" className="min-w-0">
              <TruncatedText as="span" text={view.name} className="min-w-0" />
            </GhostButton>
          </Tooltip>
        ) : null}
        {versions.length > 1 ? (
          <OverflowMenu
            ariaLabel={words.versions}
            align="start"
            items={versions.map((each) => ({
              id: String(each.version),
              label: each.note ? words.versionWithNote(each.version, each.note) : words.version(each.version),
              onSelect: () => setAt({ ...at, picked: each === newest ? null : each.version }),
            }))}
            renderTriggerControl={(props) => (
              <GhostButton size="sm" {...props} aria-label={words.pickVersion(version)} className="shrink-0">
                {words.version(version)}
                <ChevronDownGlyph className="icon-xs" />
              </GhostButton>
            )}
          />
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1">{read?.ok ? comments.actions : null}</div>
      </div>
      {/* A pin stands over the point that it is on, so one at the top of a drawing needs room there. */}
      <div className={`min-h-0 flex-1 overflow-auto px-4 pb-4 ${drawn ? 'pt-5' : ''}`}>
        {!read ? (
          <ArtifactWait />
        ) : !read.ok ? (
          <ArtifactFailed message={read.message} again={again} />
        ) : (
          // A document's links and files are its chat's, on the machine that the chat runs on.
          <ConversationTransportProvider value={view.transport}>
            <ArtifactOwnerContext.Provider value={owner}>
              <ConversationLinkProvider
                workspaceId={view.key.workspaceId}
                agentId={view.key.agentId}
                viewKey={`artifact:${opened.agentId}:${artifact.id}`}
                cwd={view.cwd}
                workspaceRoot={view.key.workspaceRoot}
              >
                <ArtifactBody
                  key={`${artifact.id}@${version}`}
                  title={title}
                  format={format}
                  read={read.read}
                  pickRef={pickRef}
                  onRightClick={comments.onRightClick}
                  layer={comments.layer}
                />
              </ConversationLinkProvider>
            </ArtifactOwnerContext.Provider>
          </ConversationTransportProvider>
        )}
      </div>
    </>
  )
}

import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { ChatGlyph } from '../../../AppIcons'
import { ResidentChatContext } from '../../../residents/residentChat'
import { CloseIconButton, GhostButton, IconButton, OverflowMenu, Tooltip, TruncatedText } from '../../../ui'
import { ChevronDownGlyph } from '../../../ui/CommonGlyphs'
import { Modal } from '../../../ui/Modal'
import { FOCUS_RING_INSET_CLASS, OVERLAY_SHELL_CLASS } from '../../../ui/tokens'
import { AgentChatView } from '../../agentPanelChunks'
import { ChatViewErrorBoundary } from '../ChatViewErrorBoundary'
import { ConversationLinkProvider } from '../conversationLinks'
import { ConversationTransportProvider } from '../conversationTransport'
import { useVisualComments, type PickOnVisual } from '../visualComments'
import { VisualCommentsProvider } from '../visualCommentStore'
import { ArtifactBody, ArtifactFailed, ArtifactWait } from './ArtifactBody'
import { ArtifactGlyph } from './ArtifactGlyph'
import { artifactContentKey } from './artifactKey'
import { useArtifactContent, useChatArtifacts } from './chatArtifacts'
import {
  ArtifactOwnerContext,
  closeArtifact,
  InArtifactContext,
  NoChatBesideContext,
  useArtifactChatView,
  useLentResident,
  type ArtifactChatView,
  type OpenedArtifact,
} from './openArtifact'

// An artifact, open: the artifact on the left, and on the right the chat that
// owns it, whole and live, so that whoever opened it from anywhere sees whose
// it is, says something about it, and watches the next version come.
//
// The two are one dialog. In a window too narrow for both, one shows at a
// time, and a button named for the other goes to it; the chat stays mounted
// either way, since the comments are in its draft.
//
// The dialog has one close button, which closes the two of them. It stands at
// the dialog's top right, over the chat and never in a header of the chat's, so
// it is there while the chat is still coming and where it is gone. In a narrow
// window the side that shows has it. A sub-agent's view in here covers its
// parent's chat (SubagentChatHost) and so has no close of its own.

const words = copy.panels.agentChat.artifacts
/** Two sides at once, and so the artifact's own header needs no close (the dialog's is over the chat). */
const ONLY_WHEN_NARROW = 'min-[900px]:hidden'
const PANE = `${OVERLAY_SHELL_CLASS} flex min-h-0 min-w-0 flex-col overflow-hidden`

export default function ArtifactDialog({ opened }: { opened: OpenedArtifact }) {
  const titleId = useId()
  const { owner, agentId } = opened
  const chatView = useArtifactChatView(owner.workspaceId, agentId)
  // Kept once it is known: going up from a sub-agent to its parent, beside its artifact, takes its view away.
  const lastRef = useRef<ArtifactChatView | null>(null)
  if (chatView) lastRef.current = chatView
  const view = chatView ?? (lastRef.current ? { ...lastRef.current, comments: null } : null)
  const [side, setSide] = useState<'artifact' | 'chat'>('artifact')
  const artifactRef = useRef<HTMLElement>(null)
  const chatRef = useRef<HTMLElement>(null)
  // The button that was pressed goes with its side, and would take the keyboard's place with it.
  const goTo = (to: typeof side) => {
    flushSync(() => setSide(to))
    ;(to === 'chat' ? chatRef : artifactRef).current?.focus()
  }
  // The chat's own place goes first (`useHeldByArtifact`), and saves the last words typed there as it does.
  const [chatComes, setChatComes] = useState(false)
  useEffect(() => setChatComes(true), [])
  const [noChat, setNoChat] = useState(false)
  const resident = useLentResident()
  const chatName = view?.name ?? words.chat
  return (
    <Modal open onClose={closeArtifact} labelledBy={titleId} layout="window">
      <section
        ref={artifactRef}
        tabIndex={-1}
        className={`${PANE} flex-1 ${FOCUS_RING_INSET_CLASS} ${side === 'chat' ? 'max-[900px]:hidden' : ''}`}
        aria-labelledby={titleId}
        data-artifact-open={opened.artifactId}
      >
        {view ? (
          <VisualCommentsProvider value={view.comments}>
            <ArtifactPane opened={opened} view={view} titleId={titleId} onShowChat={() => goTo('chat')} />
          </VisualCommentsProvider>
        ) : (
          <>
            <UnnamedHeader titleId={titleId} />
            {noChat ? <ArtifactFailed message={words.gone} /> : <ArtifactWait />}
          </>
        )}
      </section>
      <aside
        ref={chatRef}
        tabIndex={-1}
        aria-label={words.itsChat(chatName)}
        data-artifact-chat=""
        className={`${PANE} ${FOCUS_RING_INSET_CLASS} relative w-[min(38%,480px)] max-[900px]:w-full ${side === 'chat' ? '' : 'max-[900px]:hidden'}`}
      >
        <header
          // design-tokens-allow: the room that the dialog's close button takes over the header
          className={`flex min-h-control-lg shrink-0 items-center gap-2 pl-3 pr-12 ${
            // A sub-agent's view has a header of its own.
            agentId === owner.rootAgentId ? '' : ONLY_WHEN_NARROW
          }`}
        >
          <ChatGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
          <TruncatedText
            as="h3"
            text={chatName}
            className="min-w-0 flex-1 text-body font-medium text-[color:var(--text-strong)]"
          />
          <GhostButton size="sm" className={`shrink-0 ${ONLY_WHEN_NARROW}`} onClick={() => goTo('artifact')}>
            {words.back}
          </GhostButton>
        </header>
        <CloseIconButton
          size="md"
          aria-label={copy.ui.modal.close}
          onClick={closeArtifact}
          className="absolute right-2 top-1 z-[var(--z-float)]"
        />
        <div className="min-h-0 flex-1">
          <InArtifactContext.Provider value={true}>
            <ChatViewErrorBoundary
              chatKey={`${owner.chat.environment?.route ?? ''}:${owner.chat.chatId}:${owner.rootAgentId}`}
            >
              <NoChatBesideContext.Provider value={setNoChat}>
                <ResidentChatContext.Provider value={resident}>
                  <Suspense fallback={null}>
                    {chatComes ? (
                      <AgentChatView workspaceId={owner.workspaceId} agentId={owner.rootAgentId} chat={owner.chat} />
                    ) : null}
                  </Suspense>
                </ResidentChatContext.Provider>
              </NoChatBesideContext.Provider>
            </ChatViewErrorBoundary>
          </InArtifactContext.Provider>
        </div>
      </aside>
    </Modal>
  )
}

/** The header while the artifact's own name is not known: the dialog has a name from the start. */
function UnnamedHeader({ titleId }: { titleId: string }) {
  return (
    <header className="flex items-center justify-between py-2 pl-4 pr-2">
      <h2 id={titleId} className="text-title font-semibold text-[color:var(--text-strong)]">
        {words.artifact}
      </h2>
      <CloseIconButton
        size="md"
        aria-label={copy.ui.modal.close}
        onClick={closeArtifact}
        className={ONLY_WHEN_NARROW}
      />
    </header>
  )
}

function ArtifactPane({
  opened,
  view,
  titleId,
  onShowChat,
}: {
  opened: OpenedArtifact
  view: ArtifactChatView
  titleId: string
  onShowChat: () => void
}) {
  const artifacts = useChatArtifacts(view.transport, view.key)
  const artifact = artifacts?.find((each) => each.id === opened.artifactId)
  if (artifact)
    return <Shown artifact={artifact} opened={opened} view={view} titleId={titleId} onShowChat={onShowChat} />
  return (
    <>
      <UnnamedHeader titleId={titleId} />
      {artifacts ? <ArtifactFailed message={words.gone} /> : <ArtifactWait />}
    </>
  )
}

function Shown({
  artifact,
  opened,
  view,
  titleId,
  onShowChat,
}: {
  artifact: StudioArtifact
  opened: OpenedArtifact
  view: ArtifactChatView
  titleId: string
  onShowChat: () => void
}) {
  const { versions, title, format } = artifact
  // The version picked; none follows the newest, so the next one shows as the agent saves it.
  const [picked, setPicked] = useState(opened.version === versions[0]?.version ? null : opened.version)
  const { version } = versions.find((each) => each.version === picked) ?? versions[0]!
  const { read, again } = useArtifactContent(view.transport, view.key, artifact.id, version)
  const pickRef = useRef<PickOnVisual | null>(null)
  const pick = useCallback<PickOnVisual>(async (share, screen) => (await pickRef.current?.(share, screen)) ?? null, [])
  // The chat is beside it, so the artifact stays open when its comments go.
  const stay = useCallback(() => undefined, [])
  const visual = useMemo(
    () => ({
      content: artifactContentKey(artifact.id, version),
      name: words.named(title, version),
      kind: format === 'picture' ? ('picture' as const) : ('drawing' as const),
      turnId: opened.version === version ? opened.turnId : null,
    }),
    [artifact.id, version, title, format, opened.version, opened.turnId],
  )
  const comments = useVisualComments(visual, stay, pick)
  return (
    <>
      <header className="flex min-h-control-lg flex-wrap items-center gap-2 py-2 pl-4 pr-2">
        <ArtifactGlyph format={format} className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
        <TruncatedText
          as="h2"
          id={titleId}
          text={title}
          className="min-w-0 text-title font-semibold tracking-tight text-[color:var(--text-strong)]"
        />
        {versions.length > 1 ? (
          <OverflowMenu
            ariaLabel={words.versions}
            align="start"
            items={versions.map((each) => ({
              id: String(each.version),
              label: each.note ? words.versionWithNote(each.version, each.note) : words.version(each.version),
              onSelect: () => setPicked(each === versions[0] ? null : each.version),
            }))}
            renderTriggerControl={(props) => (
              <GhostButton size="sm" {...props} aria-label={words.pickVersion(version)}>
                {words.version(version)}
                <ChevronDownGlyph className="icon-xs" />
              </GhostButton>
            )}
          />
        ) : (
          <span className="text-meta text-[color:var(--text-muted)]">{words.version(version)}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Tooltip content={words.itsChat(view.name)}>
            <IconButton
              size="sm"
              tone="subtle"
              className={ONLY_WHEN_NARROW}
              aria-label={words.itsChat(view.name)}
              onClick={onShowChat}
            >
              <ChatGlyph className="icon-sm" />
            </IconButton>
          </Tooltip>
          {read?.ok ? comments.actions : null}
          <CloseIconButton
            size="md"
            aria-label={copy.ui.modal.close}
            onClick={closeArtifact}
            className={`ml-2 ${ONLY_WHEN_NARROW}`}
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-5">
        {!read ? (
          <ArtifactWait />
        ) : !read.ok ? (
          <ArtifactFailed message={read.message} again={again} />
        ) : (
          // A document's links and files are its chat's, on the machine that the chat runs on.
          <ConversationTransportProvider value={view.transport}>
            <ArtifactOwnerContext.Provider value={opened.owner}>
              <ConversationLinkProvider
                workspaceId={view.key.workspaceId}
                agentId={view.key.agentId}
                viewKey={`artifact:${titleId}`}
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
      <footer className="px-4 py-2 text-meta text-[color:var(--text-muted)]">
        {view.comments ? words.commentsGoTo(view.name) : words.madeIn(view.name)}
      </footer>
    </>
  )
}

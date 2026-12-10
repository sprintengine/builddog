// The greeting above New chat's box: the brand's hound head and one line
// (owner, 2026-12-09). It is a greeting, not a splash screen, so the hound is
// small. When the pane is short the hound goes first and then the line
// (`.new-chat-greeting` in index.css), so nothing is cut in half or overlaps
// the box below.
//
// The hound is the brand kit's one-colour head, drawn straight from the kit's
// vector file: the light hound on a dark theme and the dark hound on a light
// one, chosen as the window resolves its theme (useResolvedColorScheme).
//
// With Dog turned on (Settings ▸ Appearance), Dog waits here in the hound's
// place, facing the person, and can be petted. Off, the hound stays as it is.

import houndOnDark from '../../../../../../resources/brand/kit/hound-mono-on-dark.svg'
import houndOnLight from '../../../../../../resources/brand/kit/hound-mono-on-light.svg'
import { useResolvedColorScheme } from '../../../hooks/useAppTheme'
import { copy } from '../../../../../shared/copy'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { ChatDog } from '../../dog/ChatDog'

const NO_ENTRIES: never[] = []

export function NewChatGreeting() {
  const scheme = useResolvedColorScheme()
  const dog = useWorkspaceStore((s) => s.appSettings.appearance.dog)
  return (
    <>
      {dog ? (
        <ChatDog
          activeTurn={false}
          awaitingApproval={false}
          entries={NO_ENTRIES}
          scale={3}
          className="new-chat-greeting-hound shrink-0"
        />
      ) : (
        <img
          src={scheme === 'light' ? houndOnLight : houndOnDark}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-new-chat-hound={scheme}
          className="new-chat-greeting-hound h-10 shrink-0 select-none object-contain"
        />
      )}
      <h1 className="new-chat-greeting-line mt-3 shrink-0 text-center text-title font-semibold tracking-[-0.01em] text-[color:var(--text-strong)]">
        {copy.workspace.agentComposer.newAgentPanel.whatShouldWeBuild}
      </h1>
    </>
  )
}

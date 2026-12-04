import { useMemo, type JSX } from 'react'

import { returnedPromptsFor, useReturnedPromptStore, type ReturnedPrompt } from '../../../store/returnedPromptStore'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { GhostButton } from '../../ui'
import { ComposerTrayRow } from '../agentChat/composerTray'
import { copy } from '../../../../../shared/copy'

// A first message that never reached this terminal agent's CLI, shown in the
// agent's own pane with Copy message (owner, 2026-11-30: the bell was the only
// place that text survived, and the bell is gone). It sits at the foot of the
// pane, where the paused strip sits, so the terminal's output above it keeps
// its place. It is this chat's own warning row, not a strip across the
// workspace, and it stays until the person dismisses it: the message is often
// the only copy of what they wrote.
//
// The message shows under the sentence, three lines at most, so the person
// can tell which message it was before copying it whole.

export function ReturnedPromptRows({
  workspaceId,
  agentId,
}: {
  workspaceId: string
  agentId: string
}): JSX.Element | null {
  const prompts = useReturnedPromptStore((state) => state.prompts)
  const dismiss = useReturnedPromptStore((state) => state.dismiss)
  const mine = useMemo(() => returnedPromptsFor(prompts, workspaceId, agentId), [prompts, workspaceId, agentId])
  if (mine.length === 0) return null
  return (
    <div className="flex-none bg-[color:var(--bg-app)] font-sans">
      {mine.map((prompt) => (
        <ReturnedPromptRow key={prompt.id} prompt={prompt} onDismiss={() => dismiss(prompt.id)} />
      ))}
    </div>
  )
}

function ReturnedPromptRow({ prompt, onDismiss }: { prompt: ReturnedPrompt; onDismiss: () => void }): JSX.Element {
  return (
    <div data-returned-prompt={prompt.id}>
      <ComposerTrayRow
        tone="warn"
        role="group"
        summary={prompt.title}
        ariaLabel={prompt.title}
        onDismiss={onDismiss}
        actions={
          <GhostButton size="xs" onClick={() => void copyToClipboardWithToast(prompt.text)}>
            {copy.panels.returnedPromptRows.copyMessage}
          </GhostButton>
        }
      >
        <div>
          <span className="font-medium">{prompt.title}.</span> <span>{prompt.reason}</span>
        </div>
        <div className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-meta text-[color:var(--text-muted)]">
          {prompt.text}
        </div>
      </ComposerTrayRow>
    </div>
  )
}

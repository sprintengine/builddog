import type { JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { GhostButton, InlineNotice, LifecycleGlyph, OutlineButton } from '../../ui'
import { WorkingMark } from '../../ui/WorkingMark'

const words = copy.workspace.agentComposer.containerSetupLines

/**
 * A chat's container being set up, as New chat shows it in the space above
 * the box: the steps that are done, quiet, above the one under way, which
 * wears the working mark. A making that failed says why in that same place,
 * as a sentence, where the step under way was.
 */
export function ContainerSetupLines({
  steps,
  failed,
  onRetry,
  onWithoutContainer,
}: {
  /** Every step taken so far, the newest last. */
  steps: string[]
  /** Why the making failed, once it has. */
  failed: string | null
  /** Set the container up again, with the same message. */
  onRetry: () => void
  /** Take the container off the chat, which leaves the message in the box to send. */
  onWithoutContainer: () => void
}): JSX.Element {
  const done = failed ? steps : steps.slice(0, -1)
  const current = failed ? null : (steps.at(-1) ?? null)
  return (
    <div className="flex w-full max-w-[34rem] flex-col gap-1.5 text-left">
      {done.map((step, index) => (
        <p key={`${index}:${step}`} className="flex items-center gap-2 text-meta text-[color:var(--text-muted)]">
          <LifecycleGlyph state={failed && index === done.length - 1 ? 'failed' : 'done'} live={false} />
          {step}
        </p>
      ))}
      {current ? (
        <p role="status" className="flex items-center gap-2 text-body text-[color:var(--text-strong)]">
          {current}
          <WorkingMark label={current} />
        </p>
      ) : null}
      {failed ? (
        <InlineNotice
          tone="error"
          action={
            <>
              <OutlineButton size="xs" onClick={onRetry}>
                {words.tryAgain}
              </OutlineButton>
              <GhostButton size="xs" onClick={onWithoutContainer}>
                {words.withoutAContainer}
              </GhostButton>
            </>
          }
        >
          {plainError(failed).text}
        </InlineNotice>
      ) : null}
    </div>
  )
}

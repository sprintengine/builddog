import type { JSX } from 'react'

import { WorkingMark } from '../../ui/WorkingMark'

/**
 * A chat's container being set up, as New chat shows it in the space above
 * the box: the steps that are done, quiet, above the one under way, which
 * wears the working mark. A making that failed says why in that same place,
 * as a sentence, where the step under way was.
 */
export function ContainerSetupLines({
  steps,
  failed,
}: {
  /** Every step taken so far, the newest last. */
  steps: string[]
  /** Why the making failed, once it has. */
  failed: string | null
}): JSX.Element {
  const done = failed ? steps : steps.slice(0, -1)
  const current = failed ? null : (steps.at(-1) ?? null)
  return (
    <div className="flex w-full max-w-[34rem] flex-col gap-1.5 text-left">
      {done.map((step, index) => (
        <p key={`${index}:${step}`} className="text-meta text-[color:var(--text-muted)]">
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
        <p role="alert" className="text-body text-[color:var(--text-strong)]">
          {failed}
        </p>
      ) : null}
    </div>
  )
}

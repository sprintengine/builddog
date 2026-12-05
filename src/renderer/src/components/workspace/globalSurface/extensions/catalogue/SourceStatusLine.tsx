// The status line under a source's head (see sourceStatus.ts for what it says
// and why it is one line).
//
// Drawn from the kit, not as a notice card: a sync that worked is content, so
// it is muted copy with no tone at all (the inline-notice entry: "there is no
// success notice"), and a shortfall wears the warn lifecycle glyph beside its
// words rather than a tinted card the width of the pane. The causes sit behind
// a quiet link with a chevron, the app's disclosure, and open below it, set
// apart by space alone (a new rule would only stack under the head's). The one
// action is a ghost button at the trailing edge, so the line holds one link and
// one control rather than two links in a sentence.

import React, { useId, useState, type JSX } from 'react'

import { copy } from '../../../../../../../shared/copy'
import { ChevronDownIcon } from '../../../../AppIcons'
import { GhostButton, LifecycleGlyph, LinkButton } from '../../../../ui'
import type { SourceStatus } from './sourceStatus'

const words = copy.workspace.globalSurface.extensions.catalogue.sourceStatus

export function SourceStatusLine({
  status,
  syncing,
  onRetry,
  onOpenGitHubSettings,
}: {
  status: SourceStatus | null
  /** True while this source's Sync runs; "Try again" is that Sync. */
  syncing: boolean
  onRetry: () => void
  onOpenGitHubSettings: () => void
}): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  if (!status) return null
  const { outcome, shortfall } = status

  const action =
    shortfall?.action === 'github-settings' ? (
      <GhostButton size="xs" onClick={onOpenGitHubSettings}>
        {words.addAGitHubToken}
      </GhostButton>
    ) : shortfall?.action === 'retry' ? (
      <GhostButton size="xs" busy={syncing} disabled={syncing} onClick={onRetry}>
        {words.tryAgain}
      </GhostButton>
    ) : null

  return (
    <div className="text-body leading-6 text-[color:var(--text-muted)]">
      <div className="flex items-start gap-2">
        {/* A wrapping row rather than running text, so the glyph centres on the
            line and a narrow pane breaks between clauses, not inside one. */}
        <p role="status" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
          {outcome ? (
            <>
              {outcome.tone === 'warn' ? <LifecycleGlyph state="needs_input" live={false} /> : null}
              <span>{outcome.text}</span>
            </>
          ) : null}
          {outcome && shortfall ? <span aria-hidden>·</span> : null}
          {shortfall ? (
            <>
              <LifecycleGlyph state="needs_input" live={false} />
              <span>{shortfall.summary}</span>
              <span aria-hidden>·</span>
              <LinkButton
                ink="quiet"
                underline="never"
                size="inherit"
                aria-expanded={open}
                aria-controls={detailsId}
                onClick={() => setOpen((value) => !value)}
              >
                {words.details}
                <ChevronDownIcon
                  className={`icon-xs ml-0.5 inline-block align-middle transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`}
                />
              </LinkButton>
            </>
          ) : null}
        </p>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {shortfall ? (
        <ul id={detailsId} hidden={!open} className="mt-1.5 space-y-1 text-meta leading-5">
          {shortfall.details.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

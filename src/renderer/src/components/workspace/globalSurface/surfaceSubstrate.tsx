// The shared canvas for the door surfaces (Design / Automations / Reviews).
// Loading, empty and error had each grown three dialects, one per door; this
// module is the single source for them, so every door reads and behaves the
// same.
//
// SurfaceCanvasState renders exactly one of three states:
//   - loading: a spinner and a line.
//   - empty: the kit EmptyState, or the richer first-run canvas when the door
//     has never held anything.
//   - error: the shared error card, always with "Try again", never a dead end
//     and never a blocking dialog.

import React, { type JSX } from 'react'

import { GhostButton } from '../../ui/Buttons'
import { EmptyState } from '../../ui/EmptyState'
import { InlineNotice } from '../../ui/InlineNotice'
import { Spinner } from '../../ui/Spinner'
import { copy as appCopy } from '../../../../../shared/copy'

export type SurfaceCanvasStateProps =
  | { kind: 'loading'; label: string }
  | {
      kind: 'empty'
      /** An svg glyph (from `AppIcons` or the door's own mark) — never a text
       *  character: the glyph spec forbids characters as icons. */
      glyph: React.ReactNode
      title: string
      body?: React.ReactNode
      /** The one call-to-action (never a dead end for a first-time surface). */
      action?: React.ReactNode
      /**
       * The door has never held anything — "No reviews yet", "Nothing here
       * yet". Only that canvas keeps the richer treatment (the accent-soft
       * disc and a title-sized heading), per the empty-state ruling.
       * Everything else — a list narrowed to nothing, a scan that failed, no
       * project open — is the quiet kit `EmptyState`, the same one a pane one
       * click away already renders. Defaults to false so a new call site gets
       * the quiet state unless it says otherwise.
       */
      firstRun?: boolean
    }
  | {
      kind: 'error'
      /** Plain sentence: what happened, in the user's terms. */
      title: string
      /** What it means / the one next step. */
      hint?: string
      /** Raw technical string, shown only behind "Show details". */
      detail?: string
      onRetry: () => void
      /** Label for the retry action; defaults to "Try again". */
      retryLabel?: string
      /** Extra recovery action(s) rendered before "Try again" (e.g. "Open settings"). */
      extraAction?: React.ReactNode
    }

export function SurfaceCanvasState(props: SurfaceCanvasStateProps): JSX.Element {
  if (props.kind === 'loading') {
    return (
      <div className="flex h-full w-full items-center justify-center gap-2 text-meta text-[color:var(--text-muted)]">
        <Spinner size={14} />
        {props.label}
      </div>
    )
  }
  if (props.kind === 'empty') {
    if (!props.firstRun) {
      return (
        <EmptyState density="pane" glyph={props.glyph} title={props.title} body={props.body} action={props.action} />
      )
    }
    // First run only: the one canvas that earns the accent disc and a heading.
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 py-8 text-center">
        <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-[color:var(--accent-primary-soft)] text-[color:var(--accent-primary)]">
          {props.glyph}
        </div>
        <h3 className="text-title font-semibold text-[color:var(--text-strong)]">{props.title}</h3>
        {props.body ? (
          <p className="max-w-[46ch] text-meta leading-5 text-[color:var(--text-muted)]">{props.body}</p>
        ) : null}
        {props.action ? <div className="mt-2 flex items-center gap-2">{props.action}</div> : null}
      </div>
    )
  }
  // Error: the shared error card. Non-blocking (never a dialog), always a retry —
  // the rail stays present because the shell, not this canvas, owns the rail.
  return (
    <div className="flex h-full w-full items-center justify-center px-6">
      <InlineNotice
        tone="error"
        title={props.title}
        hint={props.hint}
        detail={props.detail}
        className="w-full max-w-md"
        action={
          <>
            {props.extraAction}
            <GhostButton onClick={props.onRetry}>
              {props.retryLabel ?? appCopy.workspace.globalSurface.surfaceSubstrate.tryAgain}
            </GhostButton>
          </>
        }
      />
    </div>
  )
}

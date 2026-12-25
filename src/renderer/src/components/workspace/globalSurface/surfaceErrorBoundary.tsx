// The door error boundary, on its own so the shell can hold it from
// boot. A door failure is contained to the door: without this, any throw in a
// surface's render — or a lazy chunk failing to load — propagated to the root
// and white-screened the whole renderer. The fallback follows the copy-voice
// error shape: state first, blast radius named, two recoveries — remount the
// surface, or close the door and keep working.
//
// The card is a notice in the canvas, never a dialog: the shell keeps its rail.

import React from 'react'

import { GhostButton } from '../../ui/Buttons'
import { InlineNotice } from '../../ui/InlineNotice'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.globalSurface.surfaceErrorBoundary

interface GlobalSurfaceErrorBoundaryProps {
  /** The door id ("design", "automations", …) — names the surface in the log line. */
  surfaceId: string
  /** Human name for the fallback title ("Reviews hit a problem and stopped"). */
  surfaceLabel: string
  onClose: () => void
  children: React.ReactNode
}

interface GlobalSurfaceErrorBoundaryState {
  failed: boolean
}

export class GlobalSurfaceErrorBoundary extends React.Component<
  GlobalSurfaceErrorBoundaryProps,
  GlobalSurfaceErrorBoundaryState
> {
  state: GlobalSurfaceErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): GlobalSurfaceErrorBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.error(`[global-surface] the ${this.props.surfaceId} door crashed`, error)
  }

  componentDidUpdate(previous: GlobalSurfaceErrorBoundaryProps): void {
    // The boundary instance is reused as the operator moves between doors; a
    // failure in one surface must not stick to the next one.
    if (previous.surfaceId !== this.props.surfaceId && this.state.failed) {
      // oxlint-disable-next-line react/no-did-update-set-state -- guarded reset, runs once per switch
      this.setState({ failed: false })
    }
  }

  render(): React.ReactNode {
    if (this.state.failed) {
      return (
        <div className="flex h-full w-full items-center justify-center px-6">
          <InlineNotice
            tone="error"
            title={words.hitAProblemAndStopped(this.props.surfaceLabel)}
            className="w-full max-w-md"
            action={
              <>
                <GhostButton onClick={this.props.onClose}>{words.close}</GhostButton>
                <GhostButton onClick={() => this.setState({ failed: false })}>{words.reloadSurface}</GhostButton>
              </>
            }
          />
        </div>
      )
    }
    return this.props.children
  }
}

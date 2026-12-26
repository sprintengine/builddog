import React from 'react'
import { LoadingLine } from './LoadingLine'

export type LoadingOverlayProps = {
  /** Sentence-case message describing the work in progress. */
  label: string
  /** Optional class for the outer wrapper, when the panel needs absolute positioning. */
  className?: string
}

/**
 * Centered loading state, for a pane or a window with nothing to draw yet: the
 * kit's `LoadingLine` in the middle of the space. It fills its container.
 */
export function LoadingOverlay({ label, className }: LoadingOverlayProps) {
  return (
    <div className={`flex h-full w-full flex-1 items-center justify-center px-6 ${className ?? ''}`}>
      <LoadingLine label={label} place="bare" />
    </div>
  )
}

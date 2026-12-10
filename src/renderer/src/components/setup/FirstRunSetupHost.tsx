import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'

import { leaveFirstRunSetup, useFirstRunSetup } from './firstRunSetup'

// Where first-run setup is drawn: a layer over the whole window, beside the app
// rather than inside it, so the app mounts underneath as usual and ending setup
// is only taking the layer away. While setup shows, the app is made inert, so
// nothing under the layer takes focus, a click or a key.

const SetupSurface = React.lazy(() => import('./SetupSurface'))

// A setup that fails to draw must not keep anyone out of the app: it is left
// as if it had been finished, and the app is there underneath.
class SetupErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.error('[setup] first-run setup failed to draw, so the app opens without it', error)
    leaveFirstRunSetup()
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function FirstRunSetupHost() {
  const open = useFirstRunSetup((state) => state.open)

  useEffect(() => {
    const app = document.getElementById('root')
    if (!app || !open) return
    app.inert = true
    return () => {
      app.inert = false
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <SetupErrorBoundary>
      <React.Suspense fallback={<div className="setup-surface" data-full="" />}>
        <SetupSurface />
      </React.Suspense>
    </SetupErrorBoundary>,
    document.body,
  )
}

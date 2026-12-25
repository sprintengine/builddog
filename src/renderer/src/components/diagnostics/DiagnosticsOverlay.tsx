import { useCallback } from 'react'
import DiagnosticsContent from './DiagnosticsContent'
import { GhostButton } from '../ui'
import { Modal } from '../ui/Modal'
import { copy } from '../../../../shared/copy'

type Props = {
  onClose: () => void
}

// In-app modal shell around DiagnosticsContent: `Modal` supplies the scrim,
// the geometry, Escape, click-outside, the focus trap and focus restore, and
// this file supplies what is actually diagnostics-specific — a Pop-out action
// that reopens the same panel as a standalone window (so it can live on a
// second monitor while you work). The data/tables live in DiagnosticsContent,
// shared with that window.
//
// It used to be a hand-built shell: its own scrim, its own Escape listener, its
// own focus/restore effect, and its own `rounded-xl` / `border-strong` /
// `max-w-[1100px]` geometry — a fifth answer to a question the kit already
// answers.
export default function DiagnosticsOverlay({ onClose }: Props) {
  const handlePopOut = useCallback(() => {
    window.api
      .diagnosticsOpenWindow()
      .then(() => onClose())
      .catch((error) => {
        console.error('[Diagnostics] Failed to open the diagnostics window:', error)
      })
  }, [onClose])

  return (
    <Modal
      open
      onClose={onClose}
      label={copy.diagnostics.diagnosticsOverlay.performanceDiagnostics}
      size="workbench"
      layout="panel"
    >
      <DiagnosticsContent
        headerActions={
          <>
            <GhostButton
              size="xs"
              onClick={handlePopOut}
              className="font-mono"
              aria-label={copy.diagnostics.diagnosticsOverlay.openDiagnosticsInASeparate}
            >
              {copy.diagnostics.diagnosticsOverlay.popOut}
            </GhostButton>
            <GhostButton
              size="xs"
              onClick={onClose}
              className="font-mono"
              aria-label={copy.diagnostics.diagnosticsOverlay.closeDiagnostics}
            >
              {copy.diagnostics.diagnosticsOverlay.close}
            </GhostButton>
          </>
        }
      />
    </Modal>
  )
}

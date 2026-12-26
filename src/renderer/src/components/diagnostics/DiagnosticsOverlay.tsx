import { useCallback, useId } from 'react'
import DiagnosticsContent from './DiagnosticsContent'
import { CloseIconButton, IconButton, OpenInWindowGlyph, Tooltip } from '../ui'
import { reportFailure } from '../../utils/reportFailure'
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
  const titleId = useId()
  const handlePopOut = useCallback(() => {
    window.api
      .diagnosticsOpenWindow()
      .then(() => onClose())
      .catch((error) => {
        reportFailure(copy.diagnostics.diagnosticsOverlay.couldNotOpenAWindow, error)
      })
  }, [onClose])

  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="workbench" layout="panel">
      <DiagnosticsContent
        titleId={titleId}
        headerActions={
          <>
            <Tooltip content={copy.diagnostics.diagnosticsOverlay.openDiagnosticsInASeparate} placement="bottom">
              <IconButton
                size="md"
                onClick={handlePopOut}
                aria-label={copy.diagnostics.diagnosticsOverlay.openDiagnosticsInASeparate}
              >
                <OpenInWindowGlyph className="icon-sm" />
              </IconButton>
            </Tooltip>
            <CloseIconButton
              size="md"
              aria-label={copy.diagnostics.diagnosticsOverlay.closeDiagnostics}
              onClick={onClose}
            />
          </>
        }
      />
    </Modal>
  )
}

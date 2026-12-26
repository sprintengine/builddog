import React, { useCallback, useId } from 'react'

import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { copy } from '../../../../shared/copy'
import { orThrow } from '../../utils/reportFailure'
import { UnreadableRow, WaitingLine } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CopyGlyphButton, SettingCard } from '../ui'
import { Modal, ModalBody, ModalHeader } from '../ui/Modal'

const words = copy.settings.sshMachinesSection

/**
 * The diagnostics of an SSH machine or a container, redacted for copying: read
 * when the dialog opens. A read that fails is said as a failure, never printed
 * where the text goes, as if it were the machine's own output.
 */
export function MachineDiagnosticsDialog({
  machine,
  api,
  onClose,
}: {
  machine: SshEnvironmentSummary
  api: Pick<Window['api'], 'sshEnvironmentDiagnostics'>
  onClose: () => void
}): React.JSX.Element {
  const titleId = useId()
  const read = useCallback(
    async () => orThrow(await api.sshEnvironmentDiagnostics(machine.id)) as { ok: true; text: string },
    [api, machine.id],
  )
  const { value, error, reading, retry } = useRead(read)
  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="wide">
      <ModalHeader title={words.diagnosticsFor(machine.label)} titleId={titleId} onClose={onClose} />
      <ModalBody>
        {value ? (
          // The text alone, with the one thing to do with it in its corner.
          <div className="relative">
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)] py-2 pl-3 pr-8 font-mono text-meta text-[color:var(--text-default)]">
              {value.text}
            </pre>
            <span className="absolute right-1.5 top-1.5">
              <CopyGlyphButton text={value.text} label={words.copyTheDiagnostics} size="xs" />
            </span>
          </div>
        ) : error ? (
          <SettingCard>
            <UnreadableRow label={words.diagnostics} error={error} reading={reading} onRetry={retry} />
          </SettingCard>
        ) : (
          <WaitingLine label={words.gettingDiagnostics(machine.label)} />
        )}
      </ModalBody>
    </Modal>
  )
}

import { useId, useState } from 'react'

import { MCP_HTTP_CLIENT_NAME_MAX, mcpHttpClientConfig, type McpHttpStatus } from '../../../../shared/mcp-http'
import { STUDIO_MCP_SERVER_ID } from '../../../../shared/product-identity'
import { copy } from '../../../../shared/copy'
import { accessApi } from '../../studio/access'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { isImeKey } from '../../utils/imeKey'
import { useAction } from '../actions/useAction'
import { Field, GhostButton, Input, PrimaryButton } from '../ui'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal'

// "Add a client": its name, and then what to paste into it. The button used to
// be "Copy MCP URL", which copied nothing until a name had been typed, and
// then put a secret on the clipboard that was never shown: a person who copied
// something else before pasting had lost it.

const words = copy.settings.mcpHttpSettings

export function AddMcpClientDialog({
  onStatus,
  onClose,
}: {
  onStatus: (status: McpHttpStatus) => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ name: string; config: string } | null>(null)
  const action = useAction()
  const titleId = useId()
  const nameId = useId()
  const adding = action.busy('add')
  const ready = name.trim() !== '' && !adding

  const add = () => {
    if (!ready) return
    void action.run({
      key: 'add',
      failed: words.couldNotAdd,
      act: () => accessApi.mcpHttpCreate(name.trim()),
      done: (answer) => {
        onStatus(answer.status)
        if (answer.ok)
          setMade({
            name: answer.client.name,
            config: mcpHttpClientConfig(STUDIO_MCP_SERVER_ID, answer.url, answer.token),
          })
      },
    })
  }

  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="standard">
      <ModalHeader
        title={made ? words.connectClient(made.name) : words.addAClient}
        titleId={titleId}
        onClose={onClose}
      />
      {made ? (
        <>
          <ModalBody className="space-y-3">
            <p className="text-body leading-5 text-[color:var(--text-default)]">{words.pasteIntoItsSettings}</p>
            <pre className="max-h-64 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-[color:var(--border-default)] bg-[color:var(--bg-surface)] p-3 font-mono text-meta text-[color:var(--text-default)]">
              {made.config}
            </pre>
          </ModalBody>
          <ModalFooter>
            <GhostButton size="md" onClick={onClose}>
              {words.done}
            </GhostButton>
            <PrimaryButton size="md" autoFocus onClick={() => void copyToClipboardWithToast(made.config)}>
              {words.copyTheSettings}
            </PrimaryButton>
          </ModalFooter>
        </>
      ) : (
        <>
          <ModalBody>
            <Field label={words.client} htmlFor={nameId}>
              <Input
                id={nameId}
                autoFocus
                value={name}
                maxLength={MCP_HTTP_CLIENT_NAME_MAX}
                placeholder={words.editor}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (!isImeKey(event) && event.key === 'Enter') add()
                }}
              />
            </Field>
          </ModalBody>
          <ModalFooter>
            <GhostButton size="md" onClick={onClose}>
              {words.cancel}
            </GhostButton>
            <PrimaryButton size="md" onClick={add} busy={adding} disabled={!ready}>
              {adding ? words.adding : words.add}
            </PrimaryButton>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

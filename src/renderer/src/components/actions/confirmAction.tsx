import React, { useId, useState } from 'react'
import { create } from 'zustand'

import { copy } from '../../../../shared/copy'
import { logFailure, plainError, type PlainError } from '../../utils/plainError'
import { InlineNotice } from '../ui'
import { DangerButton, PrimaryButton } from '../ui/Buttons'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../ui/Modal'
import { orThrow, reportFailure } from '../../utils/reportFailure'

// The question before something that cannot be taken back. A yes that closes
// the dialog and then fails leaves the person believing that it happened: the
// machine they revoked still has its access. So the act runs in here. The
// dialog stays up while it works, closes when it is done, and on a failure says
// why with Try again. Not for a harmless act, or one with an undo.

const words = copy.actions

export type ConfirmedAct = {
  /** The question: "Revoke mac-mini's access?" */
  title: string
  /** What is lost, by name, and what is kept. */
  body: React.ReactNode
  /** The act, as a verb: "Revoke". */
  confirmLabel: string
  /** What it says while it works: "Revoking…". */
  pendingLabel: string
  /** `default` for a yes that takes nothing away, such as a restart. */
  tone?: 'danger' | 'default'
  /** The heading of a failure: "Couldn't revoke mac-mini's access". */
  failed: string
  /** The act. An answer of `ok: false` counts as a failure, like a throw. */
  act: () => Promise<unknown>
}

type Asked = ConfirmedAct & { id: number; answer: (did: boolean) => void }

let nextId = 0
const useAsked = create<{ asked: Asked | null }>()(() => ({ asked: null }))
// The questions whose act is running: each is answered by its act, not by what happens to its dialog.
const working = new WeakSet<Asked>()

/**
 * Ask, and do it on a yes. Answers whether it was done. A question that is
 * still open gives way to a new one, as if it had been cancelled. One whose act
 * has started answers when the act ends, also after its dialog has closed, so
 * an act that never ends never answers: do not hold anything back on it.
 */
export function confirmAction(act: ConfirmedAct): Promise<boolean> {
  return new Promise((resolve) => {
    const before = useAsked.getState().asked
    if (before && !working.has(before)) before.answer(false)
    useAsked.setState({ asked: { ...act, id: ++nextId, answer: resolve } })
  })
}

/** Draws the question. Mounted once for each window, beside the app. */
export function ConfirmActionHost(): React.JSX.Element | null {
  const asked = useAsked((state) => state.asked)
  if (!asked) return null
  return <ConfirmActionDialog key={asked.id} asked={asked} />
}

function ConfirmActionDialog({ asked }: { asked: Asked }): React.JSX.Element {
  const titleId = useId()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<PlainError | null>(null)
  const open = () => useAsked.getState().asked === asked
  const close = (did: boolean) => {
    if (open()) useAsked.setState({ asked: null })
    asked.answer(did)
  }

  const go = async () => {
    working.add(asked)
    setPending(true)
    setFailure(null)
    try {
      orThrow(await asked.act())
      close(true)
    } catch (error) {
      // Closed while it worked: the reason goes to a toast, since it has no dialog left to stand in.
      if (!open()) {
        reportFailure(asked.failed, error)
        asked.answer(false)
        return
      }
      working.delete(asked)
      const plain = plainError(error)
      logFailure(asked.failed, plain)
      setFailure(plain)
      setPending(false)
    }
  }
  // Closing does not stop an act that has started, and must not trap a person behind one that hangs.
  const dismiss = () => (pending ? useAsked.setState({ asked: null }) : close(false))

  const Confirm = asked.tone === 'default' ? PrimaryButton : DangerButton
  return (
    <Modal open onClose={dismiss} labelledBy={titleId} size="confirm" asks>
      <ModalHeader title={asked.title} titleId={titleId} onClose={dismiss} />
      <ModalBody className="space-y-3">
        <div className="text-body leading-5 text-[color:var(--text-default)]">{asked.body}</div>
        {failure ? (
          <InlineNotice
            noAction="control-beside"
            tone="error"
            title={asked.failed}
            hint={failure.text}
            {...(failure.detail ? { detail: failure.detail } : {})}
          />
        ) : null}
      </ModalBody>
      <ModalFooter>
        <ModalButton type="button" onClick={dismiss}>
          {pending ? words.close : words.cancel}
        </ModalButton>
        <Confirm size="md" onClick={() => void go()} busy={pending} autoFocus>
          {pending ? asked.pendingLabel : failure ? words.tryAgain : asked.confirmLabel}
        </Confirm>
      </ModalFooter>
    </Modal>
  )
}

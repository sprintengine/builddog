import { useEffect, useRef, useState } from 'react'
import { ConfirmDialogProvider, useConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { CursorErrorPopover } from '@renderer/components/ui/CursorErrorPopover'
import { Drawer } from '@renderer/components/ui/Drawer'
import { Field } from '@renderer/components/ui/Field'
import { FocusTrap } from '@renderer/components/ui/FocusTrap'
import { IconButton, OutlineButton } from '@renderer/components/ui/Buttons'
import { Input } from '@renderer/components/ui/Input'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '@renderer/components/ui/Modal'
import { SearchGlyph } from '@renderer/components/ui/CommonGlyphs'
import { TerminalPopover } from '@renderer/components/ui/TerminalPopover'
import { Toast } from '@renderer/components/ui/Toast'
import { ToastRegion } from '@renderer/components/ui/ToastRegion'
import { Tooltip } from '@renderer/components/ui/Tooltip'
import { TruncatedText } from '@renderer/components/ui/TruncatedText'
import { showToast } from '@renderer/store/toastStore'
import { LONG, LONG_PATH, noop, within, type Page, type Specimen } from '../specimen'

type Ask = (dialog: ReturnType<typeof useConfirmDialog>) => Promise<unknown>

/** A question as the app asks it: through the provider's own calls. */
function Asked({ ask }: { ask: Ask }) {
  const dialog = useConfirmDialog()
  return (
    <OutlineButton className="m-4" onClick={() => void ask(dialog)}>
      Ask
    </OutlineButton>
  )
}

const question = (name: string, ask: Ask, ...steps: NonNullable<Page['steps']>): Page => ({
  name,
  covers: ['ConfirmDialogProvider'],
  draw: () => (
    <ConfirmDialogProvider>
      <Asked ask={ask} />
    </ConfirmDialogProvider>
  ),
  steps: [{ click: 'Ask' }, ...steps],
})

function Toasts() {
  useEffect(() => {
    showToast({ tone: 'good', title: 'Copied the branch name' })
    showToast({ tone: 'warn', title: LONG, description: LONG, autoDismissMs: false })
  }, [])
  return <ToastRegion />
}

function Terminal({ done }: { done: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <div style={{ padding: 48 }}>
      <OutlineButton ref={setAnchor}>Install</OutlineButton>
      <TerminalPopover anchor={anchor} done={done} onClose={noop}>
        <pre style={{ margin: 0, padding: 8 }}>$ npm install</pre>
      </TerminalPopover>
    </div>
  )
}

function Trapped() {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <FocusTrap>
      <OutlineButton ref={first}>First</OutlineButton>
      <OutlineButton>Last</OutlineButton>
    </FocusTrap>
  )
}

const modal = (size: 'confirm' | 'standard' | 'wide', long = false): Page => ({
  name: long ? 'Modal-long' : `Modal-${size}`,
  covers: ['Modal', 'ModalHeader', 'ModalBody', 'ModalFooter', 'ModalButton'],
  draw: () => (
    <Modal open onClose={noop} labelledBy="title" size={size}>
      <ModalHeader
        title={long ? LONG : 'Add a machine'}
        subtitle={long ? LONG_PATH : 'It shows beside this one.'}
        titleId="title"
        onClose={noop}
      />
      <ModalBody>
        <Field label="Name">
          <Input defaultValue="mac-mini" />
        </Field>
        {long ? Array.from({ length: 30 }, (_, index) => <p key={index}>{LONG}</p>) : null}
      </ModalBody>
      <ModalFooter>
        <ModalButton>Cancel</ModalButton>
        <ModalButton variant="danger">Remove</ModalButton>
        <ModalButton variant="primary">Add</ModalButton>
      </ModalFooter>
    </Modal>
  ),
})

export const specimens: Specimen[] = [
  modal('confirm'),
  modal('standard'),
  modal('wide'),
  modal('standard', true),
  question('confirm', ({ confirm }) => confirm({ title: 'Stop the agent?', body: 'What it did so far is kept.' })),
  question('confirm-danger', ({ confirm }) =>
    confirm({ title: 'Delete the chat?', body: LONG, tone: 'danger', confirmLabel: 'Delete' }),
  ),
  question('confirm-three-ways', ({ choose }) =>
    choose({ title: 'Save your changes?', confirmLabel: 'Save', alternateLabel: 'Don’t save' }),
  ),
  question(
    'prompt',
    ({ prompt }) =>
      prompt({
        title: 'Rename the file',
        inputLabel: 'Name',
        initialValue: 'server.ts',
        validate: (value) => (value === 'server.ts' ? null : 'There is a file with that name.'),
      }),
    { press: 'End' },
    { press: 'x' },
  ),
  {
    name: 'Drawer',
    covers: ['Drawer'],
    draw: () => (
      <Drawer open onClose={noop} title="Side question" ariaLabel="Side question about this chat">
        <Drawer.Body>{LONG}</Drawer.Body>
      </Drawer>
    ),
  },
  {
    name: 'Drawer-long-title',
    covers: ['Drawer'],
    draw: () => (
      <Drawer open onClose={noop} title={`${LONG}. ${LONG}`} ariaLabel="Side question" titleWraps>
        <Drawer.Body>{LONG}</Drawer.Body>
      </Drawer>
    ),
  },
  {
    name: 'Toast',
    covers: ['Toast'],
    cells: {
      ...Object.fromEntries(
        (['neutral', 'accent', 'good', 'warn', 'error'] as const).map((tone) => [
          tone,
          within(340, () => <Toast tone={tone} title="Moved to mac-mini" autoDismissMs={false} onDismiss={noop} />),
        ]),
      ),
      'with everything': within(340, () => (
        <Toast
          tone="error"
          title="Couldn’t push the branch"
          description="The remote has newer commits."
          detail="! [rejected] main -> main"
          autoDismissMs={false}
          onDismiss={noop}
          actions={[
            { id: 'a', label: 'Pull first', primary: true, run: noop },
            { id: 'b', label: 'Pulling', busy: true, run: noop },
          ]}
        />
      )),
      'long text': within(340, () => (
        <Toast tone="warn" title={LONG} description={LONG_PATH} autoDismissMs={false} onDismiss={noop} />
      )),
    },
  },
  { name: 'ToastRegion', covers: ['ToastRegion'], draw: Toasts },
  ...(['top', 'right', 'bottom', 'left'] as const).map((placement) => ({
    name: `Tooltip-${placement}`,
    covers: ['Tooltip'],
    draw: () => (
      <div style={{ display: 'grid', placeItems: 'center', height: 300 }}>
        <Tooltip content={placement === 'bottom' ? LONG : 'Find a chat'} placement={placement} openDelayMs={0}>
          <IconButton aria-label="Find">
            <SearchGlyph className="icon-sm" />
          </IconButton>
        </Tooltip>
      </div>
    ),
    steps: [{ hover: 'Find' }],
  })),
  {
    name: 'TruncatedText',
    covers: ['TruncatedText'],
    draw: () => (
      <div style={{ width: 200, padding: 48 }}>
        <TruncatedText text="Short enough" />
        <TruncatedText text={LONG} />
      </div>
    ),
    steps: [{ hover: LONG }],
  },
  {
    name: 'CursorErrorPopover',
    covers: ['CursorErrorPopover'],
    draw: () => (
      <CursorErrorPopover message="There is nothing to go to here." anchor={{ x: 200, y: 120 }} onDismiss={noop} />
    ),
  },
  { name: 'TerminalPopover', covers: ['TerminalPopover'], draw: () => <Terminal done={false} /> },
  { name: 'TerminalPopover-done', covers: ['TerminalPopover'], draw: () => <Terminal done /> },
  {
    name: 'FocusTrap',
    covers: ['FocusTrap'],
    draw: Trapped,
    // Forward from the last control comes back to the first.
    steps: [{ press: 'Tab' }, { press: 'Tab' }],
  },
]

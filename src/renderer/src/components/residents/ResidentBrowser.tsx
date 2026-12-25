import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'

import type { ComputerDestination, ComputerView, Resident } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import {
  computerInputSender,
  computerKey,
  pagePoint,
  webAddress,
  type ComputerInputSender,
} from '../../studio/computerInput'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { computerApi } from '../../studio/residents'
import { showToast } from '../../store/toastStore'
import { useWindowPageVisible } from '../../utils/windowActivity'
import { ChevronLeftIcon } from '../AppIcons'
import { IconButton, Input, OutlineButton, PrimaryButton, RefreshIcon, Textarea, Tooltip } from '../ui'
import { ComputerScreen, frameWidthFor, type PageSize } from './ComputerScreen'
import { ResidentFigure, residentClip } from './ResidentFigure'

const words = copy.residents
/** The address bar's row, which is `h-10`. */
const ADDRESS_BAR_HEIGHT = 40

export function residentProblem(title: string, error: unknown): void {
  showToast({ tone: 'error', title, description: errorMessage(error) })
}

// The agent's page, filling the main area: the page, its address, Take control
// and Hand back. While the person has control the frame is ringed in the accent
// and their mouse and keys go to the page. Leaving the view hands back.
export function ResidentBrowser({
  target,
  resident,
  view,
  onView,
}: {
  target: EnvironmentTarget
  resident: Resident
  view: ComputerView | null
  onView: (view: ComputerView) => void
}): JSX.Element {
  const { id, name } = resident
  const visible = useWindowPageVisible()
  const mine = view?.control === 'you'
  const [size, setSize] = useState<PageSize>({ width: 1280, height: 800 })
  const [busy, setBusy] = useState(false)
  // A page that the person took to nowhere is still theirs to steer and to hand back.
  const shown = view !== null && (mine || view.open || view.help !== null)
  const stage = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState<PageSize | null>(null)

  useLayoutEffect(() => {
    const element = stage.current
    if (!element) return
    const measure = (): void => {
      const { clientWidth: width, clientHeight: height } = element
      if (width > 0 && height > 0) setRoom({ width, height })
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [shown])
  // As wide as fits with the page's own shape under its address bar.
  const width = room
    ? Math.floor(Math.min(room.width, Math.max(0, room.height - ADDRESS_BAR_HEIGHT) * (size.width / size.height)))
    : null

  const held = useRef(false)
  held.current = mine
  useEffect(
    () => () => {
      if (held.current) computerApi.handBack(target, id).catch(() => undefined)
    },
    [target, id],
  )

  const ask = async (title: string, work: () => Promise<ComputerView>): Promise<void> => {
    setBusy(true)
    try {
      onView(await work())
    } catch (error) {
      residentProblem(title, error)
    } finally {
      setBusy(false)
    }
  }
  const go = (to: ComputerDestination): void =>
    void ask(words.couldNotOpenPage, () => computerApi.navigate(target, id, to))

  if (!shown) {
    return (
      <p className="m-auto max-w-80 rounded-md bg-[color:var(--bg-surface-raised)] px-4 py-3 text-center text-body text-[color:var(--text-default)]">
        {view === null ? words.connecting(name) : view.available ? words.noPage(name) : words.noBrowser}
      </p>
    )
  }
  const status = mine
    ? words.youAreInControl
    : view.control === 'someone-else'
      ? words.someoneElse
      : (view.help?.reason ?? (resident.state === 'working' ? words.browsing(name) : null))
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-4 px-5 pb-5 pt-1">
      <div ref={stage} className="resident-stage">
        <div data-mine={mine || undefined} className="resident-frame" style={{ width: width ?? '100%' }}>
          <AddressBar url={view.url} mine={mine} busy={busy} onGo={go} />
          <div className="relative w-full" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
            <ComputerScreen
              target={visible ? target : null}
              resident={id}
              name={name}
              maxWidth={frameWidthFor(width ?? 1280, window.devicePixelRatio || 1)}
              onSize={setSize}
            />
            {mine ? <Hands target={target} resident={id} page={size} /> : null}
          </div>
        </div>
      </div>
      <div className="resident-plate flex max-w-full shrink-0 items-center gap-3 py-2 pl-3 pr-2">
        <ResidentFigure
          look={resident.look}
          clip={mine ? 'waiting-for-input' : residentClip(resident.state)}
          size={30}
        />
        {/* Kept while it is empty, so that a screen reader hears the next words. */}
        <span role="status" className="min-w-0 text-body text-[color:var(--text-strong)] empty:hidden">
          {status}
        </span>
        {mine ? (
          <PrimaryButton
            size="md"
            busy={busy}
            onClick={() => void ask(words.couldNotHandBack, () => computerApi.handBack(target, id))}
          >
            {words.handBack}
          </PrimaryButton>
        ) : view.control === 'agent' ? (
          <TakeControl
            asked={view.help !== null}
            busy={busy}
            onTake={() => void ask(words.couldNotTakeControl, () => computerApi.take(target, id))}
          />
        ) : null}
      </div>
    </div>
  )
}

/** Take control, in the accent only when the agent asked for it. */
function TakeControl({ asked, busy, onTake }: { asked: boolean; busy: boolean; onTake: () => void }): JSX.Element {
  const Button = asked ? PrimaryButton : OutlineButton
  return (
    <Button size="md" busy={busy} onClick={onTake}>
      {words.takeControl}
    </Button>
  )
}

function AddressBar({
  url,
  mine,
  busy,
  onGo,
}: {
  url: string | null
  mine: boolean
  busy: boolean
  onGo: (to: ComputerDestination) => void
}): JSX.Element {
  // What the person types, until the page goes somewhere.
  const [typed, setTyped] = useState<string | null>(null)
  useEffect(() => setTyped(null), [url, mine])
  if (!mine)
    return (
      <div className="flex h-10 items-center px-4">
        <span className="min-w-0 truncate text-meta text-[color:var(--text-muted)]">{url}</span>
      </div>
    )
  return (
    <form
      className="flex h-10 items-center gap-1 px-2"
      onSubmit={(event) => {
        event.preventDefault()
        const address = webAddress(typed ?? url ?? '')
        if (address) onGo({ url: address })
        else showToast({ tone: 'error', title: words.couldNotOpenPage, description: words.notAWebAddress })
      }}
    >
      <Tooltip content={words.back} placement="bottom">
        <IconButton aria-label={words.back} disabled={busy} onClick={() => onGo({ go: 'back' })}>
          <ChevronLeftIcon className="icon-sm" />
        </IconButton>
      </Tooltip>
      <Tooltip content={words.forward} placement="bottom">
        <IconButton aria-label={words.forward} disabled={busy} onClick={() => onGo({ go: 'forward' })}>
          <ChevronLeftIcon className="icon-sm rotate-180" />
        </IconButton>
      </Tooltip>
      <Tooltip content={words.reload} placement="bottom">
        <IconButton aria-label={words.reload} disabled={busy} onClick={() => onGo({ go: 'reload' })}>
          <RefreshIcon className="icon-sm" />
        </IconButton>
      </Tooltip>
      <Input
        aria-label={words.address}
        value={typed ?? url ?? ''}
        onChange={(event) => setTyped(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        spellCheck={false}
        autoComplete="off"
      />
    </form>
  )
}

// What takes the person's mouse and keys over the picture. It is a field that
// shows nothing: a field is what a paste and an input method write into, and
// what they write is sent to the page as text and is never kept here.
function Hands({
  target,
  resident,
  page,
}: {
  target: EnvironmentTarget
  resident: string
  page: PageSize
}): JSX.Element {
  const field = useRef<HTMLTextAreaElement>(null)
  const sender = useRef<ComputerInputSender | null>(null)
  const pageRef = useRef(page)
  pageRef.current = page

  useEffect(() => {
    const made = computerInputSender(target, resident, (error) => residentProblem(words.couldNotTakeControl, error))
    sender.current = made
    field.current?.focus({ preventScroll: true })
    return () => {
      made.stop()
      sender.current = null
    }
  }, [target, resident])

  const at = useCallback((event: { clientX: number; clientY: number }) => {
    const box = field.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 }
    return pagePoint(event, box, pageRef.current)
  }, [])

  // React hears a wheel passively, so it could not keep this window from scrolling too.
  useEffect(() => {
    const element = field.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      // Firefox counts in lines, and a page at a time is counted in pages.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageRef.current.height : 1
      sender.current?.send({ kind: 'wheel', ...at(event), dx: event.deltaX * unit, dy: event.deltaY * unit })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [at])

  const press = (type: 'down' | 'up', event: React.MouseEvent<HTMLTextAreaElement>): void => {
    if (event.button !== 0 && event.button !== 2) return
    if (type === 'down') {
      event.preventDefault()
      field.current?.focus({ preventScroll: true })
    }
    sender.current?.send({
      kind: 'pointer',
      type,
      ...at(event),
      button: event.button === 2 ? 'right' : 'left',
      clicks: Math.min(Math.max(event.detail, 1), 3),
    })
  }
  const key = (type: 'down' | 'up', event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // An input method is still making the word, which arrives whole.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const input = computerKey(type, event, window.api.platform === 'darwin')
    if (!input) return
    // Tab and Escape too: they are the page's while the person has control.
    event.preventDefault()
    event.stopPropagation()
    sender.current?.send(input)
  }
  const text = (value: string): void => {
    if (value) sender.current?.send({ kind: 'text', text: value })
  }
  return (
    <Textarea
      ref={field}
      variant="seamless"
      resize="none"
      aria-label={words.typeOnThePage}
      // What is typed here is the page's, so the window's own keys leave it alone.
      data-suppress-shortcuts=""
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      className="absolute inset-0 h-full cursor-default overflow-hidden opacity-0"
      onPointerDown={(event) => event.currentTarget.setPointerCapture?.(event.pointerId)}
      onPointerMove={(event) => sender.current?.send({ kind: 'pointer', type: 'move', ...at(event) })}
      onMouseDown={(event) => press('down', event)}
      onMouseUp={(event) => press('up', event)}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => key('down', event)}
      onKeyUp={(event) => key('up', event)}
      onPaste={(event) => {
        event.preventDefault()
        // The chat's own paste is not to hear this one.
        event.stopPropagation()
        text(event.clipboardData.getData('text/plain'))
      }}
      onDrop={(event) => event.preventDefault()}
      onCompositionEnd={(event) => {
        text(event.data)
        event.currentTarget.value = ''
      }}
      onInput={(event) => {
        // Text with no key of its own, such as a dictated word or an emoji.
        const { isComposing } = event.nativeEvent as InputEvent
        if (isComposing) return
        text(event.currentTarget.value)
        event.currentTarget.value = ''
      }}
    />
  )
}

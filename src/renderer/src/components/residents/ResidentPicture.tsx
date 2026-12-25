import { useEffect, useRef, useState, type JSX } from 'react'

import type { ComputerView } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { useWindowPageVisible } from '../../utils/windowActivity'
import { CardButton, PrimaryButton } from '../ui'
import { ComputerScreen, frameWidthFor, type PageSize } from './ComputerScreen'

const words = copy.residents
const WIDTH = 460

// Under an agent's last message, while it has a page open: a live picture of
// the page, which opens the browser view. When the agent asked for the person,
// its reason and Take control stand under the picture.
export function ResidentPicture({
  target,
  resident,
  name,
  view,
  onOpen,
  onTake,
}: {
  target: EnvironmentTarget
  resident: string
  name: string
  view: ComputerView
  onOpen: () => void
  onTake: () => void
}): JSX.Element | null {
  const box = useRef<HTMLDivElement>(null)
  const [onScreen, setOnScreen] = useState(true)
  const [size, setSize] = useState<PageSize>({ width: 1280, height: 800 })
  const visible = useWindowPageVisible()
  const shown = view.open || view.help !== null
  // Scrolled out of sight it is not followed. Watched afresh each time that it
  // comes back, since the box leaves the page while there is nothing to show.
  useEffect(() => {
    if (!box.current || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? true))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [shown])
  if (!shown) return null
  return (
    <div ref={box} className="resident-plate mt-3 overflow-hidden" style={{ width: `min(${WIDTH}px, 100%)` }}>
      {view.open ? (
        <CardButton
          aria-label={words.watch(name)}
          onClick={onOpen}
          className="w-full overflow-hidden rounded-none"
          style={{ aspectRatio: `${size.width} / ${size.height}` }}
        >
          <ComputerScreen
            target={visible && onScreen ? target : null}
            resident={resident}
            name={name}
            maxWidth={frameWidthFor(WIDTH, window.devicePixelRatio || 1)}
            onSize={setSize}
          />
        </CardButton>
      ) : null}
      {view.help ? (
        <div className="flex items-center gap-3 px-4 py-3">
          <p className="min-w-0 flex-1 text-body text-[color:var(--text-strong)]">{view.help.reason}</p>
          <PrimaryButton onClick={onTake}>{words.takeControl}</PrimaryButton>
        </div>
      ) : null}
    </div>
  )
}

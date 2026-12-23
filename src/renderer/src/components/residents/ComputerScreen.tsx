import { useCallback, useRef, useState, type JSX } from 'react'

import {
  COMPUTER_FRAME_MAX_WIDTH,
  COMPUTER_FRAME_MIN_WIDTH,
  type ComputerFrame,
} from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { useComputerFrames } from '../../studio/residents'

export type PageSize = { width: number; height: number }

/** The width of picture to ask for: what the screen can show, in steps, so that a small resize asks for nothing new. */
export function frameWidthFor(shown: number, pixelRatio: number): number {
  const wanted = Math.ceil((shown * pixelRatio) / 320) * 320
  return Math.min(Math.max(wanted, COMPUTER_FRAME_MIN_WIDTH), COMPUTER_FRAME_MAX_WIDTH)
}

// The live picture of an agent's page. Each picture is said to be seen once it
// is drawn, which is what brings the next one, so a slow window shows the
// present and not a backlog. With no target, nothing is followed and the last
// picture stays.
export function ComputerScreen({
  target,
  resident,
  name,
  maxWidth,
  onSize,
}: {
  target: EnvironmentTarget | null
  resident: string
  /** Whose page it is, for a person who cannot see the picture. */
  name: string
  maxWidth: number
  /** The page's own size, each time that it changes. */
  onSize?: (size: PageSize) => void
}): JSX.Element {
  const image = useRef<HTMLImageElement>(null)
  const drawn = useRef<(() => void) | null>(null)
  const size = useRef<PageSize | null>(null)
  const [some, setSome] = useState(false)
  const seen = useCallback(() => {
    const tell = drawn.current
    drawn.current = null
    tell?.()
  }, [])
  useComputerFrames(target, resident, maxWidth, (frame: ComputerFrame, tell) => {
    if (!image.current) return
    drawn.current = tell
    if (size.current?.width !== frame.width || size.current.height !== frame.height) {
      size.current = { width: frame.width, height: frame.height }
      onSize?.(size.current)
    }
    // Set on the element, not through React: a picture that is the same as the
    // last one still loads, and so is still said to be seen.
    image.current.src = `data:image/jpeg;base64,${frame.jpeg}`
    setSome(true)
  })
  return (
    <img
      ref={image}
      alt={copy.residents.pageOf(name)}
      draggable={false}
      onLoad={seen}
      // One that cannot be drawn must not end the stream.
      onError={seen}
      className={`block size-full select-none ${some ? '' : 'invisible'}`}
    />
  )
}

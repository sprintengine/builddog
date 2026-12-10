// Dog, drawn from the sprite sheet at a whole multiple of its 20-pixel cell,
// so each of his pixels stays a crisp square. The box keeps one size whatever
// the clip, so nothing around him moves when he changes what he is doing.
//
// A clip plays from its first frame each time it is given. A loop runs until
// the clip changes; a one-shot clip calls `onClipEnd` after its last frame, and
// the caller puts back whatever Dog should be doing by then. When the person
// asks for less motion, the clip's still picture is shown instead, and a
// one-shot clip still ends after its own length.

import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { prefersReducedMotion } from '../panels/agentChat/reducedMotion'
import { DOG_CELL, DOG_SHEET, dogClipFrames, dogStill, type DogClip } from './dogSprites'

export function DogSprite({
  clip,
  scale,
  onClipEnd,
  className,
}: {
  clip: DogClip
  /** How many screen pixels each of the sheet's pixels takes, a whole number. */
  scale: number
  onClipEnd?: () => void
  className?: string
}): JSX.Element {
  const reduced = prefersReducedMotion()
  const [shown, setShown] = useState<{ clip: DogClip; frame: number }>({ clip, frame: 0 })
  const onClipEndRef = useRef(onClipEnd)
  onClipEndRef.current = onClipEnd

  useEffect(() => {
    const { durationsMs, loop } = dogClipFrames(clip)
    let timer: ReturnType<typeof setTimeout> | undefined
    setShown({ clip, frame: 0 })
    if (reduced) {
      if (!loop) {
        const total = durationsMs.reduce((sum, ms) => sum + ms, 0)
        timer = setTimeout(() => onClipEndRef.current?.(), total)
      }
      return () => clearTimeout(timer)
    }
    let frame = 0
    const step = (): void => {
      timer = setTimeout(() => {
        frame += 1
        if (frame >= durationsMs.length) {
          if (!loop) {
            onClipEndRef.current?.()
            return
          }
          frame = 0
        }
        setShown({ clip, frame })
        step()
      }, durationsMs[frame])
    }
    step()
    return () => clearTimeout(timer)
  }, [clip, reduced])

  const size = DOG_CELL * scale
  // The frame drawn on the first render after the clip changes is the new
  // clip's first, not the old clip's frame number read on the new row.
  const frame = shown.clip === clip ? shown.frame : 0
  const style: CSSProperties = reduced
    ? {
        width: size,
        height: size,
        backgroundImage: `url(${dogStill(clip)})`,
        backgroundSize: `${size}px ${size}px`,
      }
    : {
        width: size,
        height: size,
        backgroundImage: `url(${DOG_SHEET.url})`,
        backgroundSize: `${DOG_SHEET.columns * size}px ${DOG_SHEET.rows * size}px`,
        backgroundPosition: `-${frame * size}px -${dogClipFrames(clip).row * size}px`,
      }
  return (
    <span
      aria-hidden="true"
      data-dog-clip={clip}
      className={`block shrink-0 bg-no-repeat [image-rendering:pixelated] ${className ?? ''}`}
      style={style}
    />
  )
}

// Dog, drawn from the brand mark's own blocks, which move with what he is
// doing. Each block is a layer of its own, so the compositor moves it and the
// page is not painted again while he works.
//
// A clip that loops holds still for its rest between plays. A one-shot clip
// calls `onClipEnd` after its length, and the caller puts back whatever Dog
// should be doing by then. When the person asks for less motion, he holds the
// clip's first pose, and a one-shot clip still ends after its own length.

import { useEffect, useRef, type JSX, type ReactNode } from 'react'
import { prefersReducedMotion } from '../panels/agentChat/reducedMotion'
import {
  DOG_ASPECT,
  DOG_BLOCKS,
  DOG_EYE_LINE_WIDTH,
  DOG_VIEW_BOX,
  dogClipTiming,
  dogEyes,
  dogKeyframes,
  dogPivot,
  type DogClip,
  type DogPart,
} from './dogDrawing'

export function DogFigure({
  clip,
  size,
  onClipEnd,
}: {
  clip: DogClip
  /** How wide he is, in pixels. */
  size: number
  onClipEnd?: () => void
}): JSX.Element {
  const reduced = prefersReducedMotion()
  const figure = useRef<HTMLSpanElement>(null)
  const onClipEndRef = useRef(onClipEnd)
  onClipEndRef.current = onClipEnd

  useEffect(() => {
    const { durationMs, restMs, loop } = dogClipTiming(clip)
    const layers = [...(figure.current?.querySelectorAll<HTMLElement>('[data-dog-part]') ?? [])]
    const unbroken = loop && restMs === 0
    let playing: Animation[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const play = (): void => {
      if (!reduced) {
        playing = layers.flatMap((layer) => {
          const frames = dogKeyframes(clip, layer.dataset.dogPart as DogPart)
          if (!frames || typeof layer.animate !== 'function') return []
          return layer.animate(
            frames.map((frame) => ({ ...frame, easing: 'ease-in-out' })),
            { duration: durationMs, iterations: unbroken ? Infinity : 1 },
          )
        })
      }
      if (!loop) timer = setTimeout(() => onClipEndRef.current?.(), durationMs)
      else if (!unbroken && !reduced) timer = setTimeout(play, durationMs + restMs)
    }
    play()
    return () => {
      clearTimeout(timer)
      for (const animation of playing) animation.cancel()
    }
  }, [clip, reduced])

  const eyes = dogEyes(clip)
  const part = (name: DogPart, children: ReactNode): JSX.Element => (
    <span
      data-dog-part={name}
      className="absolute inset-0"
      style={{ transformOrigin: dogPivot(name), transform: dogKeyframes(clip, name)?.[0]?.transform }}
    >
      {children}
    </span>
  )
  return (
    <span
      ref={figure}
      aria-hidden="true"
      data-dog-clip={clip}
      className="relative block shrink-0 text-[color:var(--brand-orange)]"
      style={{ width: size, height: size * DOG_ASPECT }}
    >
      {part(
        'all',
        <>
          {part(
            'head',
            <>
              {part('earBack', <Block path={DOG_BLOCKS.earBack} />)}
              {part('earFront', <Block path={DOG_BLOCKS.earFront} />)}
              <span className="absolute inset-0">
                <Block path={DOG_BLOCKS.head} />
              </span>
              {part(
                'eyes',
                <Drawing>
                  <path
                    d={eyes.path}
                    className="text-[color:var(--brand-card)]"
                    {...(eyes.line
                      ? {
                          fill: 'none',
                          stroke: 'currentColor',
                          strokeWidth: DOG_EYE_LINE_WIDTH,
                          strokeLinecap: 'round',
                        }
                      : { fill: 'currentColor' })}
                  />
                </Drawing>,
              )}
            </>,
          )}
          {part('jaw', <Block path={DOG_BLOCKS.jaw} />)}
          {part('nose', <Block path={DOG_BLOCKS.nose} />)}
        </>,
      )}
    </span>
  )
}

function Drawing({ children }: { children: ReactNode }): JSX.Element {
  return (
    <svg viewBox={DOG_VIEW_BOX} className="block size-full overflow-visible">
      {children}
    </svg>
  )
}

function Block({ path }: { path: string }): JSX.Element {
  return (
    <Drawing>
      <path d={path} fill="currentColor" />
    </Drawing>
  )
}

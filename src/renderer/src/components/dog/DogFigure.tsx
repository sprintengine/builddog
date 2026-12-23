// Dog, drawn from the brand mark's own blocks, which move with what he is
// doing. Each block is a layer of its own, so the compositor moves it and the
// page is not painted again while he works.
// `useDogClip` plays the clip.

import { useRef, type JSX, type ReactNode } from 'react'
import {
  DOG_ASPECT,
  DOG_BLOCKS,
  DOG_EYE_LINE_WIDTH,
  DOG_VIEW_BOX,
  dogEyes,
  dogKeyframes,
  dogPivot,
  type DogClip,
  type DogPart,
} from './dogDrawing'
import { useDogClip } from './useDogClip'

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
  const figure = useRef<HTMLSpanElement>(null)
  useDogClip(figure, clip, onClipEnd)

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

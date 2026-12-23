// The face of a long-lived agent, drawn from the parts that the person chose
// (src/shared/resident-drawing.ts) and moved with Dog's own clips. Each moving
// part is a layer of its own, as Dog's are, so the compositor moves it.

import { useMemo, useRef, type JSX } from 'react'

import type { ResidentLook, ResidentState } from '../../../../../packages/studio-protocol/src/public'
import {
  RESIDENT_VIEW_BOX,
  residentFace,
  type ResidentFaceLayer,
  type ResidentShape,
} from '../../../../shared/resident-drawing'
import { dogEyes, dogKeyframes, dogPivot, type DogClip, type DogPart } from '../dog/dogDrawing'
import { useDogClip } from '../dog/useDogClip'

const [, , WIDTH, HEIGHT] = RESIDENT_VIEW_BOX
const VIEW_BOX = RESIDENT_VIEW_BOX.join(' ')
const EYES_SHUT = dogEyes('sleep').path

/** What an agent's face does in each state. */
export function residentClip(state: ResidentState): DogClip {
  if (state === 'working') return 'working'
  return state === 'asleep' ? 'sleep' : 'waiting-for-input'
}

export function ResidentFigure({
  look,
  clip,
  size,
  onClipEnd,
}: {
  look: ResidentLook
  /** What it does, or null to hold still: a face that is offered as a choice. */
  clip: DogClip | null
  /** How wide it is, in pixels. */
  size: number
  onClipEnd?: () => void
}): JSX.Element {
  const figure = useRef<HTMLSpanElement>(null)
  useDogClip(figure, clip, onClipEnd, RESIDENT_VIEW_BOX)
  const face = useMemo(() => residentFace(look, clip !== null && dogEyes(clip).path === EYES_SHUT), [look, clip])

  // The head carries the ears and the eyes, so it is a group that moves, and
  // its own shape inside it does not move again.
  const layer = ({ part, shapes }: ResidentFaceLayer): JSX.Element => (
    <Layer key={part} {...(part === 'head' ? {} : { part })} clip={clip}>
      <Drawing shapes={shapes} />
    </Layer>
  )
  return (
    <span
      ref={figure}
      aria-hidden="true"
      data-resident-clip={clip ?? 'still'}
      className="relative block shrink-0"
      style={{ width: size, height: (size * HEIGHT) / WIDTH }}
    >
      <Layer part="all" clip={clip}>
        <Layer part="head" clip={clip}>
          {face.head.map(layer)}
        </Layer>
        {face.front.map(layer)}
      </Layer>
    </span>
  )
}

function Layer({
  part,
  clip,
  children,
}: {
  part?: DogPart
  clip: DogClip | null
  children: React.ReactNode
}): JSX.Element {
  if (!part) return <span className="absolute inset-0">{children}</span>
  return (
    <span
      data-dog-part={part}
      className="absolute inset-0"
      style={{
        transformOrigin: dogPivot(part, RESIDENT_VIEW_BOX),
        ...(clip ? { transform: dogKeyframes(clip, part, RESIDENT_VIEW_BOX)?.[0]?.transform } : {}),
      }}
    >
      {children}
    </span>
  )
}

function Drawing({ shapes }: { shapes: ResidentShape[] }): JSX.Element {
  return (
    <svg viewBox={VIEW_BOX} className="block size-full overflow-visible">
      {shapes.map((shape, index) =>
        shape.kind === 'fill' ? (
          <path key={index} d={shape.path} fill={shape.colour} />
        ) : (
          <path
            key={index}
            d={shape.path}
            fill="none"
            stroke={shape.colour}
            strokeWidth={shape.width}
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  )
}

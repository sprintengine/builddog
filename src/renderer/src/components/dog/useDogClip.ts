// Plays one of Dog's clips on a figure whose moving layers are marked
// `data-dog-part`: Dog himself, and the faces of the long-lived agents.
//
// A clip that loops holds still for its rest between plays. A one-shot clip
// calls `onClipEnd` after its length, and the caller puts back whatever the
// figure should be doing by then. When the person asks for less motion, the
// figure holds the clip's first pose, and a one-shot clip still ends after its
// own length. A null clip is a figure that never moves.

import { useEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from '../panels/agentChat/reducedMotion'
import { dogClipTiming, dogKeyframes, type DogBox, type DogClip, type DogPart } from './dogDrawing'

export function useDogClip(
  figure: RefObject<HTMLElement | null>,
  clip: DogClip | null,
  onClipEnd?: () => void,
  /** The box that the figure is drawn in, where it is not Dog's own. */
  box?: DogBox,
): void {
  const reduced = prefersReducedMotion()
  const onClipEndRef = useRef(onClipEnd)
  onClipEndRef.current = onClipEnd

  useEffect(() => {
    if (clip === null) return
    const { durationMs, restMs, loop } = dogClipTiming(clip)
    const layers = [...(figure.current?.querySelectorAll<HTMLElement>('[data-dog-part]') ?? [])]
    const unbroken = loop && restMs === 0
    let playing: Animation[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const play = (): void => {
      if (!reduced) {
        playing = layers.flatMap((layer) => {
          const frames = dogKeyframes(clip, layer.dataset.dogPart as DogPart, box)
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
  }, [figure, clip, reduced, box])
}

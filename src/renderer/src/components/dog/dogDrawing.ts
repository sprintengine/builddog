// Dog's blocks and his moves, read from the brand folder's own file
// (resources/brand/mascot/dog.json, whose README says what each field means).
// The phone reads the same file.

import drawing from '../../../../../resources/brand/mascot/dog.json'

export type DogClip = keyof typeof drawing.clips
export type DogPart = keyof typeof drawing.pivots

type Pose = { at: number; x?: number; y?: number; rotate?: number; scaleY?: number }

const [, , WIDTH, HEIGHT] = drawing.viewBox

/** How tall he is for his width. */
export const DOG_ASPECT = HEIGHT / WIDTH
export const DOG_VIEW_BOX = drawing.viewBox.join(' ')
export const DOG_BLOCKS = drawing.blocks
export const DOG_EYE_LINE_WIDTH = drawing.eyeLineWidth

export function dogEyes(clip: DogClip): { line: boolean; path: string } {
  return drawing.eyes[drawing.clips[clip].eyes as keyof typeof drawing.eyes]
}

export function dogClipTiming(clip: DogClip): { durationMs: number; restMs: number; loop: boolean } {
  return drawing.clips[clip]
}

/** The point that a part turns about, as a CSS transform origin. */
export function dogPivot(part: DogPart): string {
  const [left, top] = drawing.viewBox
  const [x, y] = drawing.pivots[part]
  return `${((x - left) / WIDTH) * 100}% ${((y - top) / HEIGHT) * 100}%`
}

/** A part's poses through a clip as keyframes, or null when the clip does not move it. */
export function dogKeyframes(clip: DogClip, part: DogPart): { offset: number; transform: string }[] | null {
  const moves: Partial<Record<DogPart, Pose[]>> = drawing.clips[clip].moves
  // Percentages are of the part's own box, which is the whole drawing's.
  return (
    moves[part]?.map(({ at, x = 0, y = 0, rotate = 0, scaleY = 1 }) => ({
      offset: at,
      transform: `translate(${(x / WIDTH) * 100}%, ${(y / HEIGHT) * 100}%) rotate(${rotate}deg) scaleY(${scaleY})`,
    })) ?? null
  )
}

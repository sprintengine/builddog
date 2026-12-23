// Dog's blocks and his moves, read from the brand folder's own file
// (resources/brand/mascot/dog.json, whose README says what each field means).
// The phone reads the same file.

import drawing from '../../../../../resources/brand/mascot/dog.json'

export type DogClip = keyof typeof drawing.clips
export type DogPart = keyof typeof drawing.pivots

type Pose = { at: number; x?: number; y?: number; rotate?: number; scaleY?: number }

/** The box that a drawing is made in: left, top, width and height, in its own units. */
export type DogBox = readonly number[]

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

/** The point that a part turns about, as a CSS transform origin in a drawing's box. */
export function dogPivot(part: DogPart, box: DogBox = drawing.viewBox): string {
  const [left, top, width, height] = box
  const [x, y] = drawing.pivots[part]
  return `${((x - left) / width) * 100}% ${((y - top) / height) * 100}%`
}

/** A part's poses through a clip as keyframes, or null when the clip does not move it. */
export function dogKeyframes(
  clip: DogClip,
  part: DogPart,
  [, , width, height]: DogBox = drawing.viewBox,
): { offset: number; transform: string }[] | null {
  const moves: Partial<Record<DogPart, Pose[]>> = drawing.clips[clip].moves
  // Percentages are of the part's own box, which is the whole drawing's.
  return (
    moves[part]?.map(({ at, x = 0, y = 0, rotate = 0, scaleY = 1 }) => ({
      offset: at,
      transform: `translate(${(x / width) * 100}%, ${(y / height) * 100}%) rotate(${rotate}deg) scaleY(${scaleY})`,
    })) ?? null
  )
}

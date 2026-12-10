// Dog's animations, read from the brand kit's sprite sheet
// (resources/brand/mascot): one row of 20 × 20 cells for each clip, with one
// duration for each frame and whether the clip loops. The sheet is the only
// moving picture, so a clip can always be played again from its first frame.
//
// A still picture stands in for each clip when the person asks for less
// motion. The kit draws one for every clip: the first frame of a loop, and the
// frame of a one-shot clip that shows the reaction most clearly.

import sheet from '../../../../../resources/brand/mascot/sprites.png'
import atlas from '../../../../../resources/brand/mascot/sprites.json'
import petReactionStill from '../../../../../resources/brand/mascot/pet-reaction.png'
import searchingStill from '../../../../../resources/brand/mascot/searching.png'
import sleepStill from '../../../../../resources/brand/mascot/sleep.png'
import studyingStill from '../../../../../resources/brand/mascot/studying.png'
import typingStill from '../../../../../resources/brand/mascot/typing.png'
import waitingStill from '../../../../../resources/brand/mascot/waiting-for-input.png'
import workingStill from '../../../../../resources/brand/mascot/working.png'

/** The clips that the app plays. The kit has more; each is added here when something plays it. */
export type DogClip = 'waiting-for-input' | 'working' | 'studying' | 'typing' | 'searching' | 'sleep' | 'pet-reaction'

export type DogClipFrames = {
  row: number
  durationsMs: readonly number[]
  loop: boolean
}

/** The side of one cell on the sheet, in the sheet's own pixels. */
export const DOG_CELL = atlas.frameWidth

/** The whole sheet's size in cells, which the scaled background is sized by. */
export const DOG_SHEET = {
  url: sheet,
  columns: Math.max(...Object.values(atlas.states).map((state) => state.durationsMs.length)),
  rows: Math.max(...Object.values(atlas.states).map((state) => state.row)) + 1,
}

const STILLS: Record<DogClip, string> = {
  'waiting-for-input': waitingStill,
  working: workingStill,
  studying: studyingStill,
  typing: typingStill,
  searching: searchingStill,
  sleep: sleepStill,
  'pet-reaction': petReactionStill,
}

export function dogClipFrames(clip: DogClip): DogClipFrames {
  return atlas.states[clip]
}

export function dogStill(clip: DogClip): string {
  return STILLS[clip]
}

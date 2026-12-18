# Build Dog mascot

The pixel mascot uses the swept-back ear and short muzzle of the
[BuildDog mark](https://builddog.dev/brand/lockup-mono-on-light.svg). It was
drawn on a 20 × 20 pixel grid.

## What is here

- `sprites.png` holds every animation as 20 × 20 cells, one row for each clip.
  In `sprites.json`, each clip has a zero-based row, one duration in
  milliseconds for each frame, and a flag that says whether it loops. Read the
  columns from zero, and stop after the last duration in that row.
- A 20 × 20 still PNG stands in for each clip that the app plays, for when the
  person asks for less motion: `waiting-for-input`, `working`, `studying`,
  `typing`, `searching`, `sleep` and `pet-reaction`. A looping clip's still is
  its first frame, and a one-shot clip's still is the frame that shows the
  reaction most clearly.
- `portrait.png` (20 px) and `portrait-16.png` (16 px) open the dog's chat.
  Both are the sitting dog of `waiting-for-input`, so the button and the dog in
  the chat are the same character: `portrait.png` is that still as it is, and
  `portrait-16.png` is its middle 16 × 16, which holds the whole dog. Redraw
  them from that still if it changes. The phone's icon generator also reads
  `portrait.png`.

The desktop reads the sheet and the stills in
`src/renderer/src/components/dog/dogSprites.ts`. Scale them with
nearest-neighbour sampling, and keep the display bounds steady when the clip
changes.

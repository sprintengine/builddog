# Dog

Dog is the BuildDog mark (`resources/brand/kit/hound-color.svg`) taken apart:
two ears, a head, a jaw, a nose and a pair of eyes. He has no other drawing.
What he is doing shows in how the blocks move.

`dog.json` holds the drawing and every move, and the desktop and the phone both
read it, so he looks and moves the same on each:

- `blocks` and `eyes` are SVG paths in the box that `viewBox` names. The open
  eyes are filled, and the others are lines `eyeLineWidth` wide.
- `pivots` is the point that each part turns and stretches about.
- `clips` has one entry for each thing he does. In `moves`, a part has a list
  of poses. `at` is how far through the clip the pose is, from 0 to 1, `x` and
  `y` are in the drawing's own units, `rotate` is in degrees, and anything left
  out is at rest. `restMs` is how long he holds still before a clip that loops
  plays again, so that a quiet chat is not always animating.

The desktop draws him in `src/renderer/src/components/dog/DogFigure.tsx` and the
phone in `mobile/src/features/dog/DogFigure.tsx`. When the person asks for less
motion, he holds each clip's first pose.

## The dogs that a person builds

`dog-parts.json` holds the other ears, heads, eyes, snouts and colours that a
person can give one of their agents (`docs/design/long-lived-agents.md`). It
uses the same drawing units as `dog.json`, and the parts turn about the same
`pivots` and move through the same `clips`, so every one of them can do what Dog
does.

- `viewBox` is wider than Dog's own, because it leaves room for the tallest ears
  and the longest snout.
- `colours` has a `coat` for the head and jaw and a `trim` for the ears and
  nose. `overlap` is the colour of ears that lie over the head, where the coat
  and the trim are the same.
- `ears` with `over` set are drawn over the head. The others are behind it.
- Each of the `eyes` is a list of shapes. A shape is filled with `ink` or
  `glint`, or it is a `line` that is `eyeLineWidth` wide. `shutEyes` is drawn in
  their place in a clip whose eyes are shut.

`src/shared/resident-drawing.ts` turns a choice of parts into the shapes to
draw, for the desktop and for the phone.

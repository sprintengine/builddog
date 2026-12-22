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

// The Build Dog mark inside the app: the dog from the application icon, cut out
// of its card so it stands on whatever ground it sits on (the rail's canvas,
// the nightly tile, a list row) the way the icon's dog stands on its card.
//
// It is the icon's own pixels rather than a redrawing. The art is pixel-styled
// but not on a true grid, so a vector trace would be a second drawing of the
// same dog; and the figure stays legible down to the 13px a list row asks for.
// The image is generated with the icons, from resources/brand/build-dog.png, by
// scripts/generate-icons.js; never edit it by hand.
//
// A brand mark is not themed: the dog keeps its black fur and white strokes in
// both modes, as the application icon does.

import figure from '../../assets/brand/build-dog-figure.png'

type BuildDogMarkProps = {
  /** Size it with the icon ramp (`icon-xs`, `icon-md`, …) or a size utility. */
  className?: string
}

export function BuildDogMark({ className = '' }: BuildDogMarkProps) {
  return <img src={figure} alt="" aria-hidden="true" draggable={false} className={`select-none ${className}`} />
}

export default BuildDogMark

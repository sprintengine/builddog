// The BuildDog mark inside the app: the hound from the application icon, cut
// out of its tile so it stands on whatever ground it sits on (the rail's
// canvas, the nightly tile, a list row) the way the icon's hound stands on its
// tile.
//
// The image is rendered from the brand kit's vector hound
// (resources/brand/kit/hound-color.svg) and generated with the icons by
// scripts/generate-icons.js; never edit it by hand. The nightly build's mark is
// the same hound in the kit's lavender, as the nightly icon wears it.
//
// A brand mark is not themed: the hound keeps its orange (or lavender) in both
// modes, as the application icon does.

import figure from '../../assets/brand/build-dog-figure.png'
import nightlyFigure from '../../assets/brand/build-dog-figure-nightly.png'

type BuildDogMarkProps = {
  /** Size it with the icon ramp (`icon-xs`, `icon-md`, …) or a size utility. */
  className?: string
  /** Which build's hound: the orange stable one, or the nightly's lavender. */
  channel?: 'stable' | 'nightly'
}

export function BuildDogMark({ className = '', channel = 'stable' }: BuildDogMarkProps) {
  return (
    <img
      src={channel === 'nightly' ? nightlyFigure : figure}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`select-none object-contain ${className}`}
    />
  )
}

export default BuildDogMark

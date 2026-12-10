// The BuildDog mark inside the app: the hound from the application icon, cut
// out of its tile so it stands on whatever ground it sits on (the rail's
// canvas, a list row) the way the icon's hound stands on its
// tile.
//
// The image is rendered from the brand kit's vector hound
// (resources/brand/kit/hound-color.svg) and generated with the icons by
// scripts/generate-icons.js; never edit it by hand.
//
// The stable mark is not themed: the hound keeps its orange in both modes, as
// the application icon does. The nightly's hound is white, lit by a soft
// gradient, and white would vanish on a light theme's rail. So a light theme
// draws the same hound in ink, the way the nightly icon draws it on its cream.
// Both images are in the page and the stylesheet shows one by the theme's
// mode, so a theme change swaps them with no render.

import figure from '../../assets/brand/build-dog-figure.png'
import nightlyFigure from '../../assets/brand/build-dog-figure-nightly.png'
import nightlyInkFigure from '../../assets/brand/build-dog-figure-nightly-ink.png'

type BuildDogMarkProps = {
  /** Size it with the icon ramp (`icon-xs`, `icon-md`, …) or a size utility. */
  className?: string
  /** Which build's hound: the orange stable one, or the nightly's white one. */
  channel?: 'stable' | 'nightly'
}

export function BuildDogMark({ className = '', channel = 'stable' }: BuildDogMarkProps) {
  const image = (src: string, look = '') => (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`select-none object-contain ${look} ${className}`}
    />
  )
  if (channel !== 'nightly') return image(figure)
  return (
    <>
      {image(nightlyFigure, 'build-dog-on-dark')}
      {image(nightlyInkFigure, 'build-dog-on-light')}
    </>
  )
}

export default BuildDogMark

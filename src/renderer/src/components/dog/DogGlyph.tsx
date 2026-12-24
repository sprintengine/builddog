import type { JSX } from 'react'
import { DOG_BLOCKS, dogEyes } from './dogDrawing'

// Dog as a glyph, in the ink of the glyphs beside him: on the app rail, where
// he opens the Dog bots, and in the Settings rail. He is not orange there, so that
// he is not mistaken for the product mark, which has the same outline. His
// eyes are cut out, so they show whatever he stands on.
export function DogGlyph({ className }: { className?: string }): JSX.Element {
  const { earBack, earFront, head, jaw, nose } = DOG_BLOCKS
  return (
    <svg viewBox="195 -100 1294 1294" fill="currentColor" aria-hidden="true" className={className}>
      <path d={`${earBack}${earFront}`} />
      <path fillRule="evenodd" d={`${head}${dogEyes('waiting-for-input').path}`} />
      <path d={`${jaw}${nose}`} />
    </svg>
  )
}

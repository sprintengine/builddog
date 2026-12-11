import portrait from '../../../../../resources/brand/mascot/portrait-16.png'

// Dog's face in the Settings rail, where each section has a glyph: the brand
// kit's still portrait, drawn at its own pixel size.
export function DogSettingsIcon({ className }: { className?: string }) {
  return (
    <img src={portrait} alt="" draggable={false} className={`${className ?? ''} [image-rendering:pixelated]`.trim()} />
  )
}

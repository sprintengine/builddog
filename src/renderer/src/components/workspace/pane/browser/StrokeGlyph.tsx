/** A mark drawn from one stroked path on the 16-grid, as the browser tab's bars wear theirs. */
export function StrokeGlyph({ d }: { d: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

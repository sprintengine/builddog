import { LoadingOverlay } from './LoadingOverlay'
import { copy } from '../../../../shared/copy'

// Fallback for lazy (`React.lazy` + `Suspense`) surfaces — the Settings
// overlay, the new-workspace wizard, and the first-run onboarding workspace step.
// The kit's `LoadingOverlay`, filling its container; its line waits a moment
// before it shows, so a fast chunk load never flashes.
//
// This used to render the `BuildDogSpinner` brand mark: a hex-gradient glyph
// tuned for dark, so every light theme got a washed grey mark — and it was the
// application icon. The spinner spec names one working mark and the overlay for
// panel scale; a loader is not a place for the brand (ruled 2026-09-02).
export function SuspenseFallback({ label = copy.ui.suspenseFallback.loading }: { label?: string }) {
  return (
    <div aria-busy="true" className="flex h-full w-full flex-1 items-center justify-center">
      <LoadingOverlay label={label} />
    </div>
  )
}

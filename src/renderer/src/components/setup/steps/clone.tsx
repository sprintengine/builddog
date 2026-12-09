import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The clone sub-step, opened from the projects step: sign in to a git host, then tick the
// repositories to clone.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.clone }

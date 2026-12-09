import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The projects step: Clone a repository (which opens the `clone` sub-step) and Add a folder first,
// then the folders where an agent has already been used, in one closed row.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.projects }

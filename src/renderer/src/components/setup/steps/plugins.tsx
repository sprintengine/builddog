import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The plugins sub-step of the pack: a search over every plugin.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.plugins }

import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The extensions sub-step of the pack: real extensions from the catalogue to turn on.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.extensions }

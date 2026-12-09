import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The phone sub-step of the pack: the code that pairs the phone with this computer.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.phone }

import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The theme step: a grid of themes, with a live preview on the orange side (`Aside`).
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.look }

import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The agents step: each agent with its own mark, the ones found on this computer with their version
// and one of them the default, and Install with a sign-in afterwards for the others.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.agents }

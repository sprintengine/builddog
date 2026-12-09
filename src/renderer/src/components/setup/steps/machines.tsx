import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The other-computers sub-step of the pack: Tailscale and SSH machines, to pair with or to install
// on.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.machines }

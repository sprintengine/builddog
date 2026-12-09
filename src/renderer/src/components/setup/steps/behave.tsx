import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The behaviour step: what a message does while an agent works, when an agent asks before it acts,
// and whether each chat gets its own worktree.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.behave }

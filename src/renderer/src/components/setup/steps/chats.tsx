import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The chats step: the Claude Code and Codex chats to bring in, grouped by when they were last used.
// Only its words are in place so far, so the cream side is left empty.
export const step: SetupStep = { words: copy.setup.chats }

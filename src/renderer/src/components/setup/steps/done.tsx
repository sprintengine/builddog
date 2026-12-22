import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The last step is a moment rather than a page: a tick draws itself under the mark, the headline rises, and after a couple
// of seconds setup hands the window back to the app on one new chat
// (SetupSurface's finale, firstRunSetup.ts). It has no button to press.
export const step: SetupStep = { words: copy.setup.done }

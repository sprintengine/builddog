import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The last step is a moment rather than a page: the window fills with orange,
// a tick draws itself under the hound, the headline rises, and after a couple
// of seconds setup hands the window back to the app on one new chat
// (SetupSurface's finale, firstRunSetup.ts). It has no button to press.
export const step: SetupStep = { words: copy.setup.done }

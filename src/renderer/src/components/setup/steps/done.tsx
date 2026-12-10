import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The last step fills the window with orange again. Its button hands the
// window back to the app, on one new chat (firstRunSetup.ts).
export const step: SetupStep = { words: copy.setup.done }

import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The first step fills the window with orange: the hound, the wordmark, the
// headline and one big button. The frame draws all of it from the words.
export const step: SetupStep = { words: copy.setup.welcome }

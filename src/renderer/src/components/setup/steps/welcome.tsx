import { copy } from '../../../../../shared/copy'
import type { SetupStep } from '../setupStep'

// The first step: the brand's lockup, the headline and one button. The frame
// draws all of it from the words.
export const step: SetupStep = { words: copy.setup.welcome }

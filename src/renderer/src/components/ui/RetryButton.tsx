import React, { type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { OutlineButton } from './Buttons'

/** "Try again", in one size and one wording, for the `action` of a failure's notice. */
export function RetryButton({ onClick, busy }: { onClick: () => void; busy?: boolean }): JSX.Element {
  return (
    <OutlineButton size="sm" busy={busy} onClick={onClick}>
      {copy.ui.retryButton.tryAgain}
    </OutlineButton>
  )
}

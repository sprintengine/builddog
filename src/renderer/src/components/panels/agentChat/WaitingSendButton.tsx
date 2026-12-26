import { SendGlyph } from '../../ui/ComposerGlyphs'
import { SendButton, Tooltip } from '../../ui'
import { copy } from '../../../../../shared/copy'

/** The send while it waits for a picture or a file to be added (useAttachmentHold.ts). */
export function WaitingSendButton(): React.JSX.Element {
  const words = copy.panels.agentChat.attachmentHold
  return (
    <Tooltip content={words.escToStop} placement="top">
      <SendButton size="sm" busy aria-label={words.waiting} className="w-control-sm shrink-0 px-0">
        <SendGlyph className="icon-sm" />
      </SendButton>
    </Tooltip>
  )
}

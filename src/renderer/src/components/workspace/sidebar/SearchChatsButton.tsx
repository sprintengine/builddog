import { memo } from 'react'

import { copy } from '../../../../../shared/copy'
import { requestPaletteOpen } from '../../palette/paletteOpenRequest'
import { IconButton, Tooltip } from '../../ui'
import { SearchGlyph } from '../../ui/CommonGlyphs'

/** Search, beside New chat: the palette, opened on the chats. Memoised, as the list around it draws often. */
export const SearchChatsButton = memo(function SearchChatsButton() {
  const label = copy.workspace.workspaceSidebar.searchChats
  return (
    <Tooltip content={label} placement="bottom">
      <IconButton
        size="md"
        tone="quiet"
        aria-label={label}
        onClick={() => requestPaletteOpen({ scope: 'conversations' })}
        className="shrink-0"
      >
        <SearchGlyph className="icon-sm" />
      </IconButton>
    </Tooltip>
  )
})
